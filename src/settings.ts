import { body, bool, fail, rawJson, router, text } from "./http";
import { queryJson } from "./sql";

const SELECT_SETTINGS = `SELECT json_object(
  'show_adult', json(iif((SELECT value FROM meta WHERE key = 'show_adult'), 'true', 'false')),
  'title_lang', (SELECT nullif(value, '') FROM meta WHERE key = 'title_lang')) AS json`;

export const settings = router()
  .get("/", async (c) => rawJson(c, (await queryJson(c.env.DB.prepare(SELECT_SETTINGS)))!))

  // show_adult reveals erotica and pornographic works; title_lang (like "en" or "ja-Latn") picks display titles.
  .patch("/", async (c) => {
    const o = await body(c);
    const db = c.env.DB;
    const update = db.prepare("UPDATE meta SET value = ?2 WHERE key = ?1");
    const stmts: D1PreparedStatement[] = [];
    const showAdult = bool(o.show_adult, "show_adult");
    if (showAdult != null) stmts.push(update.bind("show_adult", showAdult ? 1 : 0));
    if (o.title_lang !== undefined) {
      const lang = text(o.title_lang, "title_lang", 16) ?? "";
      if (lang && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lang)) fail("title_lang must be a language code like en or ja-Latn");
      stmts.push(update.bind("title_lang", lang));
    }
    stmts.push(db.prepare(SELECT_SETTINGS));
    return rawJson(c, (await db.batch<{ json: string }>(stmts)).at(-1)!.results[0].json);
  });
