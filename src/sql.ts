// SQL shared by the routes. Each row is built as JSON inside SQLite and the Worker only joins
// the strings: on a 2000-entry list that keeps the Worker at a few ms of CPU. Lists are joined
// row by row because one aggregate could pass D1's 2 MB limit on a single value.
// A JSON value read back from a subquery loses its JSON type, hence the json(...) wrappers.

export const BUMP_REV = "UPDATE meta SET value = value + 1 WHERE key = 'rev'";
export const REV = "(SELECT value FROM meta WHERE key = 'rev')";

/** Display title of work `w`: the language picked in settings (tags ignore case), then English, then a romanization, then the primary title. */
export const TITLE = `(SELECT t.title FROM work_title t WHERE t.work_id = w.id
  ORDER BY lower(t.lang) IS lower((SELECT value FROM meta WHERE key = 'title_lang')) DESC,
           t.lang IS 'en' DESC,
           ifnull(t.lang LIKE '%-Latn', 0) DESC,
           t.is_primary DESC,
           t.pos
  LIMIT 1)`;

export const WORK_JSON = `json_object(
  'id', w.id, 'kind', w.kind, 'content_rating', w.content_rating, 'original_lang', w.original_lang,
  'source_status', w.source_status, 'total_chapters', w.total_chapters, 'cover_url', w.cover_url,
  'title', ${TITLE},
  'titles', json((SELECT json_group_array(json_object(
      'title', t.title, 'lang', t.lang, 'trait', t.trait, 'is_primary', json(iif(t.is_primary, 'true', 'false'))
    ) ORDER BY t.pos) FROM work_title t WHERE t.work_id = w.id)),
  'ext_ids', json((SELECT json_group_object(x.provider, x.ext_id) FROM work_ext_id x WHERE x.work_id = w.id)),
  'entry_id', (SELECT l.id FROM entry l WHERE l.work_id = w.id AND l.deleted_at IS NULL))`;

export const ENTRY_JSON = `json_object(
  'id', e.id, 'work_id', e.work_id, 'status', e.status,
  'chapter', e.chapter, 'chapter_label', e.chapter_label, 'volume', e.volume, 'rating', e.rating,
  'started_at', e.started_at, 'finished_at', e.finished_at, 'rereads', e.rereads, 'priority', e.priority,
  'note', e.note, 'resume_note', e.resume_note, 'tags', json(e.tags),
  'updated_at', e.updated_at, 'rev', e.rev, 'deleted_at', e.deleted_at,
  'title', ${TITLE}, 'kind', w.kind, 'content_rating', w.content_rating, 'cover_url', w.cover_url,
  'total_chapters', w.total_chapters, 'source_status', w.source_status,
  'mangabaka_id', (SELECT x.ext_id FROM work_ext_id x WHERE x.work_id = w.id AND x.provider = 'mangabaka'))`;

export const ENTRY_FROM = "entry e JOIN work w ON w.id = e.work_id";

export const SELECT_WORK = `SELECT ${WORK_JSON} AS json FROM work w WHERE w.id = ?1`;
export const SELECT_ENTRY = `SELECT ${ENTRY_JSON} AS json FROM ${ENTRY_FROM} WHERE e.id = ?1`;

/** The json column of the first row, or null when there is none. */
export function jsonOf(result: D1Result): string | null {
  const row = result.results[0] as { json: string } | undefined;
  return row?.json ?? null;
}

/** The json column of every row, joined into a JSON array. */
export function joinJson(result: D1Result): string {
  return `[${(result.results as { json: string }[]).map((row) => row.json).join(",")}]`;
}

export async function queryJson(stmt: D1PreparedStatement): Promise<string | null> {
  return stmt.first<string>("json");
}
