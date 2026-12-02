import { BadRequest, body, bool, fail, id, list, number, object, oneOf, rawJson, required, router, text, type Obj } from "./http";
import { BUMP_REV, REV, SELECT_WORK, WORK_JSON, jsonOf, queryJson } from "./sql";

export const KINDS = ["manga", "manhwa", "manhua", "novel", "oel", "other"] as const;
const RATINGS = ["safe", "suggestive", "erotica", "pornographic"] as const;
const SOURCE_STATUSES = ["releasing", "completed", "hiatus", "cancelled", "upcoming", "unknown"] as const;
// Provider IDs are matched in this order when several point at different works.
const PREFERRED = ["mangabaka", "mangaupdates"];

type Title = { title: string; lang: string | null; trait: string | null; is_primary: boolean };

export type WorkInput = {
  id?: string;
  kind?: (typeof KINDS)[number];
  content_rating?: (typeof RATINGS)[number];
  original_lang?: string | null;
  source_status?: (typeof SOURCE_STATUSES)[number] | null;
  total_chapters?: number | null;
  cover_url?: string | null;
  titles?: Title[];
  /** null removes the provider's ID (PATCH only). */
  ext_ids?: Record<string, string | null>;
};

export type NewWork = WorkInput & { id: string; kind: (typeof KINDS)[number]; titles: Title[]; ext_ids: Record<string, string> };

function titles(v: unknown): Title[] {
  const items = list(v, "titles", 50);
  if (items.length === 0) fail("titles needs at least one title");
  return items.map((item) => {
    const t = object(item, "title");
    return {
      title: required(text(t.title, "title", 500), "title"),
      lang: text(t.lang, "lang", 16) ?? null,
      trait: text(t.trait, "trait", 32) ?? null,
      is_primary: bool(t.is_primary, "is_primary") ?? false,
    };
  });
}

function extIds(v: unknown, allowNull: boolean): Record<string, string | null> {
  const o = object(v, "ext_ids");
  const keys = Object.keys(o);
  if (keys.length > 16) fail("ext_ids has more than 16 providers");
  const out: Record<string, string | null> = {};
  for (const provider of keys) {
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(provider)) fail(`ext_ids: bad provider name ${JSON.stringify(provider)}`);
    const raw = o[provider];
    if (raw === null && allowNull) out[provider] = null;
    else if (typeof raw === "number" && Number.isSafeInteger(raw)) out[provider] = String(raw);
    else out[provider] = required(text(raw, `ext_ids.${provider}`, 64), `ext_ids.${provider}`);
  }
  return out;
}

/** Validates a work. With `patch` every field is optional and null clears nullable fields. */
export function parseWork(o: Obj, patch = false): WorkInput {
  const w: WorkInput = {};
  if (o.kind !== undefined) w.kind = required(oneOf(o.kind, "kind", KINDS), "kind");
  else if (!patch) fail("kind is required");
  if (o.content_rating !== undefined) w.content_rating = required(oneOf(o.content_rating, "content_rating", RATINGS), "content_rating");
  if (o.original_lang !== undefined) w.original_lang = text(o.original_lang, "original_lang", 16) ?? null;
  if (o.source_status !== undefined) w.source_status = oneOf(o.source_status, "source_status", SOURCE_STATUSES) ?? null;
  if (o.total_chapters !== undefined) w.total_chapters = number(o.total_chapters, "total_chapters", 0, 1e6) ?? null;
  if (o.cover_url !== undefined) {
    const url = text(o.cover_url, "cover_url", 2000) ?? null;
    if (url && !url.startsWith("https://")) fail("cover_url must be an https URL");
    w.cover_url = url;
  }
  if (o.titles !== undefined) w.titles = titles(o.titles);
  else if (!patch) fail("titles is required");
  if (o.ext_ids !== undefined && o.ext_ids !== null) w.ext_ids = extIds(o.ext_ids, patch);
  return w;
}

/** Statements that add `works` that don't exist yet. ext IDs another work owns fail the batch unless `ignoreTaken`. */
export function insertWorks(db: D1Database, works: NewWork[], ignoreTaken = false): D1PreparedStatement[] {
  const json = JSON.stringify(works);
  return [
    db.prepare(
      `INSERT INTO work (id, kind, content_rating, original_lang, source_status, total_chapters, cover_url)
       SELECT j.value ->> 'id', j.value ->> 'kind', coalesce(j.value ->> 'content_rating', 'safe'),
              j.value ->> 'original_lang', j.value ->> 'source_status', j.value ->> 'total_chapters', j.value ->> 'cover_url'
       FROM json_each(?1) j`,
    ).bind(json),
    insertTitles(db, works),
    insertExtIds(db, works, ignoreTaken),
  ];
}

function insertTitles(db: D1Database, works: { id: string; titles?: Title[] }[]) {
  return db.prepare(
    `INSERT INTO work_title (work_id, pos, title, lang, trait, is_primary)
     SELECT j.value ->> 'id', t.key, t.value ->> 'title', t.value ->> 'lang', t.value ->> 'trait', t.value ->> 'is_primary'
     FROM json_each(?1) j, json_each(j.value, '$.titles') t`,
  ).bind(JSON.stringify(works));
}

export function insertExtIds(db: D1Database, works: { id: string; ext_ids?: WorkInput["ext_ids"] }[], ignoreTaken: boolean) {
  return db.prepare(
    `INSERT ${ignoreTaken ? "OR IGNORE " : ""}INTO work_ext_id (work_id, provider, ext_id)
     SELECT j.value ->> 'id', x.key, x.value FROM json_each(?1) j, json_each(j.value, '$.ext_ids') x
     WHERE x.type = 'text'`,
  ).bind(JSON.stringify(works));
}

/** Pairs `[provider, ext_id]` of `works`, preferred providers first. */
export function extPairs(ext: WorkInput["ext_ids"] = {}): [string, string][] {
  const rank = (p: string) => (PREFERRED.includes(p) ? PREFERRED.indexOf(p) : PREFERRED.length);
  return Object.entries(ext)
    .filter((pair): pair is [string, string] => pair[1] !== null)
    .sort(([a], [b]) => rank(a) - rank(b));
}

const OWNER_OF = `SELECT work_id FROM work_ext_id WHERE (provider, ext_id) IN (SELECT value ->> 0, value ->> 1 FROM json_each(?1))`;

/** The work that owns one of `ext`, preferring mangabaka and then mangaupdates matches. */
async function ownerOf(db: D1Database, ext: WorkInput["ext_ids"], except?: string): Promise<string | null> {
  return db.prepare(
    `${OWNER_OF} AND work_id IS NOT ?2
     ORDER BY provider = 'mangabaka' DESC, provider = 'mangaupdates' DESC LIMIT 1`,
  ).bind(JSON.stringify(extPairs(ext)), except ?? null).first<string>("work_id");
}

const workNotFound = { error: "work not found" };

export const works = router()
  // A work of your own, or one the client already resolved. Sending the same id again returns the stored work.
  .post("/", async (c) => {
    const o = await body(c);
    const w = parseWork(o) as NewWork;
    w.id = id(o.id, "id") ?? crypto.randomUUID();
    w.ext_ids ??= {};
    const db = c.env.DB;
    const existing = await queryJson(db.prepare(SELECT_WORK).bind(w.id));
    if (existing) return rawJson(c, existing);
    try {
      const results = await db.batch([...insertWorks(db, [w]), db.prepare(SELECT_WORK).bind(w.id)]);
      return rawJson(c, jsonOf(results.at(-1)!)!, 201);
    } catch (err) {
      const owner = await ownerOf(db, w.ext_ids);
      if (owner) return c.json({ error: "an external ID belongs to another work", work_id: owner }, 409);
      throw err;
    }
  })

  // Finds a work by any external ID or creates it from what the client sent. The Worker never calls MangaBaka.
  .post("/resolve", async (c) => {
    const w = parseWork(await body(c)) as NewWork;
    if (!w.ext_ids || Object.keys(w.ext_ids).length === 0) fail("ext_ids needs at least one ID");
    const db = c.env.DB;
    const match = await ownerOf(db, w.ext_ids);
    if (match) {
      // The found work learns the IDs it was missing; IDs taken by other works are left alone.
      const [, found] = await db.batch([
        insertExtIds(db, [{ ...w, id: match }], true),
        db.prepare(SELECT_WORK).bind(match),
      ]);
      return rawJson(c, `{"created":false,"work":${jsonOf(found)}}`);
    }
    w.id = crypto.randomUUID();
    const results = await db.batch([...insertWorks(db, [w]), db.prepare(SELECT_WORK).bind(w.id)]);
    return rawJson(c, `{"created":true,"work":${jsonOf(results.at(-1)!)}}`, 201);
  })

  .get("/:id", async (c) => {
    const json = await queryJson(c.env.DB.prepare(SELECT_WORK).bind(c.req.param("id")));
    return json ? rawJson(c, json) : c.json(workNotFound, 404);
  })

  // Fields that are sent replace the stored ones; titles replace the whole list; ext_ids merge and null removes one.
  .patch("/:id", async (c) => {
    const workId = c.req.param("id");
    const w = parseWork(await body(c), true);
    const db = c.env.DB;
    if (!(await db.prepare("SELECT 1 FROM work WHERE id = ?1").bind(workId).first())) return c.json(workNotFound, 404);
    const columns = ["kind", "content_rating", "original_lang", "source_status", "total_chapters", "cover_url"];
    const set = columns
      .map((col) => `${col} = CASE WHEN json_type(?1, '$.${col}') IS NULL THEN ${col} ELSE ?1 ->> '${col}' END`)
      .join(", ");
    // Entries embed the work's title and cover, so they get a new rev and reach /changes.
    const stmts = [
      db.prepare(BUMP_REV),
      db.prepare(`UPDATE work SET ${set} WHERE id = ?2`).bind(JSON.stringify(w), workId),
      db.prepare(`UPDATE entry SET rev = ${REV} WHERE work_id = ?1`).bind(workId),
    ];
    if (w.titles) {
      stmts.push(
        db.prepare("DELETE FROM work_title WHERE work_id = ?1").bind(workId),
        insertTitles(db, [{ id: workId, titles: w.titles }]),
      );
    }
    if (w.ext_ids) {
      stmts.push(
        db.prepare("DELETE FROM work_ext_id WHERE work_id = ?1 AND provider IN (SELECT key FROM json_each(?2))")
          .bind(workId, JSON.stringify(w.ext_ids)),
        insertExtIds(db, [{ id: workId, ext_ids: w.ext_ids }], false),
      );
    }
    stmts.push(db.prepare(SELECT_WORK).bind(workId));
    try {
      return rawJson(c, jsonOf((await db.batch(stmts)).at(-1)!)!);
    } catch (err) {
      const owner = w.ext_ids && (await ownerOf(db, w.ext_ids, workId));
      if (owner) return c.json({ error: "an external ID belongs to another work", work_id: owner }, 409);
      throw err;
    }
  });

// Searches your own works by title. The catalog search runs in the browser against MangaBaka.
export const search = router().get("/", async (c) => {
  const q = text(c.req.query("q"), "q", 200);
  if (!q) throw new BadRequest("q is required");
  const kind = oneOf(c.req.query("kind"), "kind", KINDS) ?? null;
  const pattern = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const json = await queryJson(c.env.DB.prepare(
    `SELECT json_group_array(json(j)) AS json FROM (
       SELECT ${WORK_JSON} AS j FROM work w
       WHERE EXISTS (SELECT 1 FROM work_title t WHERE t.work_id = w.id AND t.title LIKE ?1 ESCAPE '\\')
         AND (?2 IS NULL OR w.kind = ?2)
       LIMIT 20)`,
  ).bind(pattern, kind));
  return rawJson(c, `{"works":${json}}`);
});
