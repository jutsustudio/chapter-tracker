import { describe, expect, it } from "vitest";
import { addEntry, call, newWork, uid } from "./helpers";

type Entry = { id: string; work_id: string; updated_at: number; status: string; chapter: number | null };
type Work = { id: string; ext_ids: Record<string, string> };

describe("export", () => {
  it("exports the library as JSON", async () => {
    const entry = await addEntry({ chapter: 4, tags: ["cozy"] });
    const res = await call("GET", "/api/export");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="chapter-tracker-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.body).toMatchObject({ format: "chapter-tracker", version: 1 });
    expect(res.body.entries.find((e: Entry) => e.id === entry.id)).toMatchObject({ chapter: 4, tags: ["cozy"] });
    expect(res.body.works.find((w: Work) => w.id === entry.work_id).titles).toHaveLength(1);
  });

  it("exports the library as CSV", async () => {
    const entry = await addEntry({ rating: 15, tags: ["a", "b"], note: 'said "hi", left\nthen came back' });
    const res = await call("GET", "/api/export?format=csv");
    expect(res.headers.get("content-type")).toMatch(/^text\/csv/);
    const [header] = res.body.split("\r\n");
    expect(header).toBe("title,kind,status,chapter,chapter_label,volume,rating,started_at,finished_at,rereads,priority,tags,note,resume_note,updated_at,mangabaka,mangaupdates,mal");
    expect(res.body).toContain(`${entry.title},manga,reading,,,,7.5,,,0,0,a; b,"said ""hi"", left\nthen came back",,1970-01-01T00:00:01.000Z,${entry.mangabaka_id},,`);
  });
});

describe("import", () => {
  const file = (works: unknown[], entries: unknown[]) => ({ format: "chapter-tracker", version: 1, works, entries });

  it("creates works and entries from another tracker", async () => {
    const work = { ...newWork({ kind: "novel" }), id: uid() };
    const entry = { id: uid(), work_id: work.id, status: "reading", chapter: 3, updated_at: 1000 };
    const res = await call("POST", "/api/import", file([work], [entry]));
    expect(res.body).toEqual({ works_created: 1, works_matched: 0, entries_applied: 1, entries_skipped: 0 });
    expect((await call("GET", `/api/entries/${entry.id}`)).body).toMatchObject({ kind: "novel", title: work.titles[0].title });
  });

  it("merges by external ID into existing works and entries", async () => {
    const mine = await addEntry({ chapter: 5, updated_at: 2000 });
    const stored = (await call("GET", `/api/works/${mine.work_id}`)).body as Work;
    // Another tracker made its own ids for the same series.
    const work = { ...newWork(), id: uid(), ext_ids: { mangabaka: stored.ext_ids.mangabaka, mal: uid() } };
    const older = { id: uid(), work_id: work.id, status: "dropped", chapter: 1, updated_at: 1500 };

    let res = await call("POST", "/api/import", file([work], [older]));
    expect(res.body).toEqual({ works_created: 0, works_matched: 1, entries_applied: 0, entries_skipped: 1 });
    expect((await call("GET", `/api/works/${mine.work_id}`)).body.ext_ids.mal).toBe(work.ext_ids.mal);

    res = await call("POST", "/api/import", file([work], [{ ...older, chapter: 9, updated_at: 2500 }]));
    expect(res.body.entries_applied).toBe(1);
    const entries = (await call("GET", "/api/entries")).body.entries.filter((e: Entry) => e.work_id === mine.work_id);
    expect(entries).toEqual([expect.objectContaining({ id: mine.id, status: "dropped", chapter: 9 })]);
  });

  it("keeps the newest of duplicate entries in a file", async () => {
    const work = { ...newWork(), id: uid() };
    const entries = [
      { id: uid(), work_id: work.id, status: "planned", updated_at: 1000 },
      { id: uid(), work_id: work.id, status: "completed", updated_at: 3000 },
      { id: uid(), work_id: work.id, status: "paused", updated_at: 2000 },
    ];
    const res = await call("POST", "/api/import", file([work, work], entries));
    expect(res.body).toEqual({ works_created: 1, works_matched: 0, entries_applied: 1, entries_skipped: 2 });
    expect((await call("GET", `/api/entries/${entries[1].id}`)).body.status).toBe("completed");
  });

  it("round-trips an export without duplicates", async () => {
    await addEntry();
    const exported = (await call("GET", "/api/export")).body;
    const before = (await call("GET", "/api/entries")).body.entries.length;
    const res = await call("POST", "/api/import", exported);
    expect(res.body).toMatchObject({ works_created: 0, entries_applied: 0, entries_skipped: exported.entries.length });
    expect((await call("GET", "/api/entries")).body.entries).toHaveLength(before);
  });

  it("names the item that failed and writes nothing", async () => {
    const work = { ...newWork(), id: uid() };
    let res = await call("POST", "/api/import", file([work], [{ id: uid(), work_id: work.id, status: "reading" }]));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("entries[0]: updated_at is required");
    res = await call("POST", "/api/import", file([], [{ id: uid(), work_id: uid(), status: "reading", updated_at: 1 }]));
    expect(res.body.error).toMatch(/^entries\[0\]: work .* is neither in the file nor in this tracker$/);
    expect((await call("GET", `/api/works/${work.id}`)).status).toBe(404);
    expect((await call("POST", "/api/import", { format: "mal", version: 1 })).status).toBe(400);
  });
});
