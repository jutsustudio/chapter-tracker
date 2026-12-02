import { body, bool, constraint, date, fail, id, intQuery, list, number, oneOf, rawJson, required, router, text, type Obj } from "./http";
import { BUMP_REV, ENTRY_FROM, ENTRY_JSON, REV, SELECT_ENTRY, joinJson, jsonOf } from "./sql";
import { KINDS } from "./works";

export const STATUSES = ["reading", "planned", "completed", "paused", "dropped"] as const;
const MAX_TIME = 8.64e15; // the largest Date in ms

export type EntryInput = {
  id: string;
  work_id: string;
  status: (typeof STATUSES)[number];
  chapter: number | null;
  chapter_label: string | null;
  volume: number | null;
  rating: number | null;
  started_at: string | null;
  finished_at: string | null;
  rereads: number;
  priority: number;
  note: string | null;
  resume_note: string | null;
  tags: string[];
  updated_at: number;
};

/** Validates a whole entry: a field that is left out is stored as empty. */
export function parseEntry(o: Obj, entryId: unknown): EntryInput {
  const tags = (o.tags == null ? [] : list(o.tags, "tags", 50)).map((t, i) => required(text(t, `tags[${i}]`, 64), `tags[${i}]`));
  return {
    id: required(id(entryId, "id"), "id"),
    work_id: required(id(o.work_id, "work_id"), "work_id"),
    status: required(oneOf(o.status, "status", STATUSES), "status"),
    chapter: number(o.chapter, "chapter", 0, 1e6) ?? null,
    chapter_label: text(o.chapter_label, "chapter_label", 32) ?? null,
    volume: number(o.volume, "volume", 0, 1e5) ?? null,
    rating: number(o.rating, "rating", 0, 20, true) ?? null,
    started_at: date(o.started_at, "started_at") ?? null,
    finished_at: date(o.finished_at, "finished_at") ?? null,
    rereads: number(o.rereads, "rereads", 0, 1000, true) ?? 0,
    priority: number(o.priority, "priority", 0, 3, true) ?? 0,
    note: text(o.note, "note", 10_000) ?? null,
    resume_note: text(o.resume_note, "resume_note", 2000) ?? null,
    tags: [...new Set(tags)],
    updated_at: required(number(o.updated_at, "updated_at", 0, MAX_TIME, true), "updated_at"),
  };
}

const COLUMNS = [
  "work_id", "status", "chapter", "chapter_label", "volume", "rating", "started_at", "finished_at",
  "rereads", "priority", "note", "resume_note", "updated_at",
];

/**
 * Upserts the entries in the JSON array ?1. A stored entry is replaced only by a newer `updated_at`
 * (last write wins), and a replaced tombstone comes back to life. `idExpr` picks each row's id.
 */
export function upsertEntries(idExpr: string): string {
  return `INSERT INTO entry (id, ${COLUMNS.join(", ")}, tags, rev)
    SELECT ${idExpr}, ${COLUMNS.map((col) => `j.value ->> '${col}'`).join(", ")}, j.value -> 'tags', ${REV}
    FROM json_each(?1) j WHERE true
    ON CONFLICT (id) DO UPDATE SET ${COLUMNS.map((col) => `${col} = excluded.${col}`).join(", ")},
      tags = excluded.tags, rev = excluded.rev, deleted_at = NULL
    WHERE excluded.updated_at > entry.updated_at`;
}

const UPSERT_BY_ID = upsertEntries("j.value ->> 'id'");
const SELECT_LIVE_ENTRY = `${SELECT_ENTRY} AND e.deleted_at IS NULL`;
const entryNotFound = { error: "entry not found" };

/** `p` beats the stored `col` when it is higher, or different under force (?3). */
const wins = (p: string, col: string) =>
  `(${p} IS NOT NULL AND (${col} IS NULL OR ${p} > ${col} + 1e-6 OR (?3 AND abs(${p} - ${col}) > 1e-6)))`;

export const entries = router()
  // The library: every live entry, newest change first, with the rev to pass to /changes next.
  .get("/", async (c) => {
    const status = oneOf(c.req.query("status"), "status", STATUSES) ?? null;
    const kind = oneOf(c.req.query("kind"), "kind", KINDS) ?? null;
    const db = c.env.DB;
    const [rev, rows] = await db.batch([
      db.prepare(`SELECT ${REV} AS rev`),
      db.prepare(
        `SELECT ${ENTRY_JSON} AS json FROM ${ENTRY_FROM}
         WHERE e.deleted_at IS NULL AND (?1 IS NULL OR e.status = ?1) AND (?2 IS NULL OR w.kind = ?2)
         ORDER BY e.updated_at DESC`,
      ).bind(status, kind),
    ]);
    return rawJson(c, `{"rev":${(rev.results[0] as { rev: number }).rev},"entries":${joinJson(rows)}}`);
  })

  .get("/:id", async (c) => {
    const json = jsonOf(await c.env.DB.prepare(SELECT_LIVE_ENTRY).bind(c.req.param("id")).all());
    return json ? rawJson(c, json) : c.json(entryNotFound, 404);
  })

  // Creates or replaces an entry. The id comes from the client, so a retry never makes a duplicate.
  .put("/:id", async (c) => {
    const e = parseEntry(await body(c), c.req.param("id"));
    const db = c.env.DB;
    try {
      const [, upsert, found] = await db.batch([
        db.prepare(BUMP_REV),
        db.prepare(UPSERT_BY_ID).bind(JSON.stringify([e])),
        db.prepare(SELECT_ENTRY).bind(e.id),
      ]);
      return rawJson(c, `{"applied":${upsert.meta.changes > 0},"entry":${jsonOf(found)}}`);
    } catch (err) {
      if (constraint(err) !== "unique") throw err;
      const live = await db.prepare("SELECT id FROM entry WHERE work_id = ?1 AND deleted_at IS NULL")
        .bind(e.work_id).first<string>("id");
      return c.json({ error: "this work already has an entry", entry_id: live }, 409);
    }
  })

  // Moves progress forward only, so two devices reading offline can't undo each other. force allows going back.
  .put("/:id/progress", async (c) => {
    const o = await body(c);
    const chapter = number(o.chapter, "chapter", 0, 1e6) ?? null;
    const volume = number(o.volume, "volume", 0, 1e5) ?? null;
    if (chapter === null && volume === null) fail("send chapter or volume");
    const updatedAt = required(number(o.updated_at, "updated_at", 0, MAX_TIME, true), "updated_at");
    const force = bool(o.force, "force") ?? false;
    const entryId = c.req.param("id");
    const db = c.env.DB;
    const [, update, found] = await db.batch([
      db.prepare(BUMP_REV),
      db.prepare(
        `UPDATE entry SET
           chapter = iif(${wins("?1", "chapter")}, ?1, chapter),
           chapter_label = iif(${wins("?1", "chapter")}, NULL, chapter_label),
           volume = iif(${wins("?2", "volume")}, ?2, volume),
           updated_at = ?4, rev = ${REV}
         WHERE id = ?5 AND deleted_at IS NULL AND updated_at < ?4 AND (${wins("?1", "chapter")} OR ${wins("?2", "volume")})`,
      ).bind(chapter, volume, force ? 1 : 0, updatedAt, entryId),
      db.prepare(SELECT_LIVE_ENTRY).bind(entryId),
    ]);
    const json = jsonOf(found);
    return json ? rawJson(c, `{"applied":${update.meta.changes > 0},"entry":${json}}`) : c.json(entryNotFound, 404);
  })

  // Leaves a tombstone so other devices learn about the delete from /changes.
  // Without updated_at the delete always wins: it is stamped after the entry's last change.
  .delete("/:id", async (c) => {
    const updatedAt = intQuery(c.req.query("updated_at"), "updated_at") ?? null;
    const entryId = c.req.param("id");
    const db = c.env.DB;
    const stamp = "coalesce(?2, max(?3, updated_at + 1))";
    const [, update, found] = await db.batch([
      db.prepare(BUMP_REV),
      db.prepare(
        `UPDATE entry SET updated_at = ${stamp}, deleted_at = ${stamp}, rev = ${REV}
         WHERE id = ?1 AND deleted_at IS NULL AND (?2 IS NULL OR updated_at < ?2)`,
      ).bind(entryId, updatedAt, Date.now()),
      db.prepare(SELECT_ENTRY).bind(entryId),
    ]);
    const json = jsonOf(found);
    return json ? rawJson(c, `{"applied":${update.meta.changes > 0},"entry":${json}}`) : c.json(entryNotFound, 404);
  });

// Everything that changed after rev `since`, tombstones included, oldest first.
export const changes = router().get("/", async (c) => {
  const since = intQuery(c.req.query("since"), "since");
  if (since === undefined) fail("since is required: pass 0 for everything");
  const db = c.env.DB;
  const [rev, rows] = await db.batch([
    db.prepare(`SELECT ${REV} AS rev`),
    db.prepare(`SELECT ${ENTRY_JSON} AS json FROM ${ENTRY_FROM} WHERE e.rev > ?1 ORDER BY e.rev`).bind(since),
  ]);
  return rawJson(c, `{"rev":${(rev.results[0] as { rev: number }).rev},"entries":${joinJson(rows)}}`);
});
