import { expect, it } from "vitest";
import { call, uid } from "./helpers";

// The library loads in one request. 2000 entries with notes add up to more than D1's 2 MB
// limit on a single value, so this also proves the list isn't one aggregated string.
it("lists 2000 entries in one response", async () => {
  const note = "n".repeat(1000);
  for (let part = 0; part < 2; part++) {
    const works = Array.from({ length: 1000 }, (_, i) => ({
      id: uid(),
      kind: "manhwa",
      titles: [{ title: `Tidewater Ledger ${part}-${i}`, lang: "en" }, { title: `Mulgyeol Jangbu ${part}-${i}`, lang: "ko-Latn" }],
      ext_ids: { mangabaka: uid(), mangaupdates: uid() },
      cover_url: `https://example.test/${i}.jpg`,
    }));
    const entries = works.map((w, i) => ({ id: uid(), work_id: w.id, status: "reading", chapter: i, note, tags: ["long"], updated_at: 1000 + i }));
    const res = await call("POST", "/api/import", { format: "chapter-tracker", version: 1, works, entries });
    expect(res.body).toMatchObject({ works_created: 1000, entries_applied: 1000 });
  }
  const res = await call("GET", "/api/entries");
  expect(res.body.entries.length).toBeGreaterThanOrEqual(2000);
  expect(JSON.stringify(res.body).length).toBeGreaterThan(2_000_000);
  expect((await call("GET", "/api/export")).body.entries.length).toBeGreaterThanOrEqual(2000);
});
