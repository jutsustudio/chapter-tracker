import { BadRequest, body, fail, id, list, object, oneOf, required, router, type Obj } from "./http";
import { BUMP_REV, ENTRY_FROM, ENTRY_JSON, TITLE, WORK_JSON, joinJson } from "./sql";
import { parseEntry, upsertEntries, type EntryInput } from "./entries";
import { extPairs, insertExtIds, insertWorks, parseWork, type NewWork } from "./works";

const FORMAT = "chapter-tracker";
// Keeps one import inside the free plan's 10 ms of CPU and D1's 2 MB per bound value. The web sends files in parts.
const MAX_ITEMS = 1000;

const CSV_COLUMNS = [
  "title", "kind", "status", "chapter", "chapter_label", "volume", "rating", "started_at", "finished_at",
  "rereads", "priority", "tags", "note", "resume_note", "updated_at", "mangabaka", "mangaupdates", "mal",
] as const;

const extId = (provider: string) =>
  `(SELECT x.ext_id FROM work_ext_id x WHERE x.work_id = w.id AND x.provider = '${provider}') AS ${provider}`;

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

const day = () => new Date().toISOString().slice(0, 10);
const attachment = (ext: string) => `attachment; filename="chapter-tracker-${day()}.${ext}"`;

/** Validates each item and names the one that failed: `entries[3]: status is required`. */
function each<T>(items: unknown[], name: string, parse: (o: Obj) => T): T[] {
  return items.map((item, i) => {
    try {
      return parse(object(item, "item"));
    } catch (err) {
      if (err instanceof BadRequest) fail(`${name}[${i}]: ${err.message}`);
      throw err;
    }
  });
}

export const exportRoute = router().get("/", async (c) => {
  const format = oneOf(c.req.query("format") ?? "json", "format", ["json", "csv"] as const);
  const db = c.env.DB;
  if (format === "csv") {
    const { results } = await db.prepare(
      `SELECT ${TITLE} AS title, w.kind, e.status, e.chapter, e.chapter_label, e.volume, e.rating / 2.0 AS rating,
              e.started_at, e.finished_at, e.rereads, e.priority, e.tags, e.note, e.resume_note,
              strftime('%Y-%m-%dT%H:%M:%fZ', e.updated_at / 1000.0, 'unixepoch') AS updated_at,
              ${extId("mangabaka")}, ${extId("mangaupdates")}, ${extId("mal")}
       FROM ${ENTRY_FROM} WHERE e.deleted_at IS NULL ORDER BY e.updated_at DESC`,
    ).all<Record<(typeof CSV_COLUMNS)[number], unknown>>();
    const lines = results.map((row) =>
      CSV_COLUMNS.map((col) => csvCell(col === "tags" ? (JSON.parse(String(row.tags)) as string[]).join("; ") : row[col])).join(","),
    );
    return c.body([CSV_COLUMNS.join(","), ...lines].join("\r\n") + "\r\n", 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": attachment("csv"),
    });
  }
  const [works, entries] = await db.batch([
    db.prepare(
      `SELECT ${WORK_JSON} AS json FROM work w
       WHERE EXISTS (SELECT 1 FROM entry l WHERE l.work_id = w.id AND l.deleted_at IS NULL)`,
    ),
    db.prepare(`SELECT ${ENTRY_JSON} AS json FROM ${ENTRY_FROM} WHERE e.deleted_at IS NULL ORDER BY e.updated_at DESC`),
  ]);
  const head = JSON.stringify({ format: FORMAT, version: 1, exported_at: new Date().toISOString() }).slice(0, -1);
  return c.body(`${head},"works":${joinJson(works)},"entries":${joinJson(entries)}}`, 200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": attachment("json"),
  });
});

/**
 * Merges a file from /export into this tracker. Works are matched by id, then by an external ID
 * (MangaBaka first), and created when nothing matches. Entries merge by last write wins; an entry
 * for a work that already has one updates that entry.
 */
export const importRoute = router().post("/", async (c) => {
  const o = await body(c);
  if (o.format !== FORMAT || o.version !== 1) fail(`format must be "${FORMAT}" with version 1`);
  const fileWorks = each(list(o.works ?? [], "works", MAX_ITEMS), "works", (w) => {
    const work = parseWork(w) as NewWork;
    work.id = required(id(w.id, "id"), "id");
    work.ext_ids ??= {};
    return work;
  });
  const fileEntries = each(list(o.entries ?? [], "entries", MAX_ITEMS), "entries", (e) => parseEntry(e, e.id));
  const db = c.env.DB;

  const workIds = [...new Set([...fileWorks.map((w) => w.id), ...fileEntries.map((e) => e.work_id)])];
  const [known, owned] = await db.batch([
    db.prepare("SELECT id FROM work WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(workIds)),
    db.prepare(
      `SELECT provider, ext_id, work_id FROM work_ext_id
       WHERE (provider, ext_id) IN (SELECT value ->> 0, value ->> 1 FROM json_each(?1))`,
    ).bind(JSON.stringify(fileWorks.flatMap((w) => extPairs(w.ext_ids)))),
  ]);
  const stored = new Set((known.results as { id: string }[]).map((r) => r.id));
  const key = (provider: string, extId: string) => `${provider}\n${extId}`;
  const owner = new Map(
    (owned.results as { provider: string; ext_id: string; work_id: string }[]).map((r) => [key(r.provider, r.ext_id), r.work_id]),
  );

  // File work id → id in this tracker.
  const target = new Map<string, string>();
  const created: NewWork[] = [];
  const matched: { id: string; ext_ids: NewWork["ext_ids"] }[] = [];
  for (const w of fileWorks) {
    if (target.has(w.id)) continue;
    const pairs = extPairs(w.ext_ids);
    const found = stored.has(w.id) ? w.id : pairs.map(([p, x]) => owner.get(key(p, x))).find((v) => v !== undefined);
    if (found) {
      target.set(w.id, found);
      matched.push({ id: found, ext_ids: w.ext_ids });
    } else {
      target.set(w.id, w.id);
      created.push(w);
      for (const [p, x] of pairs) if (!owner.has(key(p, x))) owner.set(key(p, x), w.id);
    }
  }

  // One entry per work and per id: the newest wins.
  const byWork = new Map<string, EntryInput>();
  fileEntries.forEach((e, i) => {
    const workId = target.get(e.work_id) ?? (stored.has(e.work_id) ? e.work_id : undefined);
    if (!workId) fail(`entries[${i}]: work ${e.work_id} is neither in the file nor in this tracker`);
    const other = byWork.get(workId);
    if (!other || e.updated_at > other.updated_at) byWork.set(workId, { ...e, work_id: workId });
  });
  const seenIds = new Set<string>();
  const entries = [...byWork.values()].filter((e) => !seenIds.has(e.id) && seenIds.add(e.id));

  const results = await db.batch([
    db.prepare(BUMP_REV),
    ...(created.length ? insertWorks(db, created, true) : []),
    ...(matched.length ? [insertExtIds(db, matched, true)] : []),
    db.prepare(
      upsertEntries(`coalesce((SELECT x.id FROM entry x WHERE x.work_id = j.value ->> 'work_id' AND x.deleted_at IS NULL), j.value ->> 'id')`),
    ).bind(JSON.stringify(entries)),
  ]);
  const applied = results.at(-1)!.meta.changes;
  return c.json({
    works_created: created.length,
    works_matched: matched.length,
    entries_applied: applied,
    entries_skipped: fileEntries.length - applied,
  });
});
