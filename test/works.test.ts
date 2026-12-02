import { describe, expect, it } from "vitest";
import { call, newWork, uid } from "./helpers";

describe("works", () => {
  it("creates a work once per id", async () => {
    const id = uid();
    const first = await call("POST", "/api/works", { ...newWork(), id, cover_url: "https://example.test/c.jpg" });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ id, kind: "manga", content_rating: "safe", cover_url: "https://example.test/c.jpg", entry_id: null });
    expect(first.body.titles[0].is_primary).toBe(true);

    const again = await call("POST", "/api/works", { ...newWork(), id });
    expect(again.status).toBe(200);
    expect(again.body.title).toBe(first.body.title);
  });

  it("validates input", async () => {
    expect((await call("POST", "/api/works", { kind: "comic", titles: [{ title: "A" }] })).status).toBe(400);
    expect((await call("POST", "/api/works", { kind: "manga", titles: [] })).status).toBe(400);
    expect((await call("POST", "/api/works", { ...newWork(), cover_url: "http://insecure.test/c.jpg" })).status).toBe(400);
    expect((await call("POST", "/api/works", "{not json")).body.error).toBe("body must be JSON");
  });

  it("resolves by any external ID and learns the missing ones", async () => {
    const mu = uid();
    const created = await call("POST", "/api/works/resolve", newWork({ ext_ids: { mangabaka: uid(), mangaupdates: mu } }));
    expect(created.status).toBe(201);
    expect(created.body.created).toBe(true);

    const mal = uid();
    const found = await call("POST", "/api/works/resolve", newWork({ ext_ids: { mangaupdates: mu, mal } }));
    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({ created: false, work: { id: created.body.work.id } });
    expect(found.body.work.ext_ids).toMatchObject({ mangaupdates: mu, mal });
    // The stored MangaBaka ID stays; a work keeps one ID per provider.
    expect(found.body.work.ext_ids.mangabaka).toBe(created.body.work.ext_ids.mangabaka);

    expect((await call("POST", "/api/works/resolve", newWork({ ext_ids: {} }))).status).toBe(400);
  });

  it("patches fields, titles and external IDs", async () => {
    const work = (await call("POST", "/api/works", newWork({ cover_url: "https://example.test/c.jpg", total_chapters: 40 }))).body;
    const res = await call("PATCH", `/api/works/${work.id}`, {
      cover_url: null,
      source_status: "completed",
      titles: [{ title: "Hoshi no Niwa", lang: "ja-Latn" }, { title: "Star Garden", lang: "en" }],
      ext_ids: { mangabaka: null, mal: "77" },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ cover_url: null, source_status: "completed", total_chapters: 40, title: "Star Garden" });
    expect(res.body.titles.map((t: { title: string }) => t.title)).toEqual(["Hoshi no Niwa", "Star Garden"]);
    expect(res.body.ext_ids).toEqual({ mal: "77" });
    expect((await call("PATCH", `/api/works/${uid()}`, { kind: "novel" })).status).toBe(404);
  });

  it("refuses an external ID that another work owns", async () => {
    const owner = (await call("POST", "/api/works", newWork())).body;
    const other = (await call("POST", "/api/works", newWork())).body;
    const res = await call("PATCH", `/api/works/${other.id}`, { ext_ids: { mangabaka: owner.ext_ids.mangabaka }, kind: "novel" });
    expect(res.status).toBe(409);
    expect(res.body.work_id).toBe(owner.id);
    // The batch rolled back as a whole.
    expect((await call("GET", `/api/works/${other.id}`)).body.kind).toBe("manga");
  });

  it("picks the display title by the language setting", async () => {
    const work = (await call("POST", "/api/works", newWork({
      titles: [{ title: "星の庭", lang: "ja", is_primary: true }, { title: "Hoshi no Niwa", lang: "ja-Latn" }, { title: "Star Garden", lang: "en" }],
    }))).body;
    expect(work.title).toBe("Star Garden");
    await call("PATCH", "/api/settings", { title_lang: "ja" });
    expect((await call("GET", `/api/works/${work.id}`)).body.title).toBe("星の庭");
    await call("PATCH", "/api/settings", { title_lang: "ja-latn" });
    expect((await call("GET", `/api/works/${work.id}`)).body.title).toBe("Hoshi no Niwa");
    await call("PATCH", "/api/settings", { title_lang: null });
  });

  it("searches stored works by title", async () => {
    const word = `Quill${uid()}`;
    const work = (await call("POST", "/api/works", newWork({ kind: "novel", titles: [{ title: `The ${word} Archive` }] }))).body;
    const res = await call("GET", `/api/search?q=${word.toLowerCase()}`);
    expect(res.body.works.map((w: { id: string }) => w.id)).toEqual([work.id]);
    expect((await call("GET", `/api/search?q=${word}&kind=manga`)).body.works).toEqual([]);
    // LIKE wildcards are matched literally.
    expect((await call("GET", "/api/search?q=%25")).body.works).toEqual([]);
  });
});

describe("settings", () => {
  it("reads and updates settings", async () => {
    expect((await call("GET", "/api/settings")).body).toEqual({ show_adult: false, title_lang: null });
    const res = await call("PATCH", "/api/settings", { show_adult: true, title_lang: "en" });
    expect(res.body).toEqual({ show_adult: true, title_lang: "en" });
    expect((await call("PATCH", "/api/settings", { title_lang: "English!" })).status).toBe(400);
    await call("PATCH", "/api/settings", { show_adult: false, title_lang: null });
  });
});
