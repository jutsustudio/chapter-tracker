import { describe, expect, it } from "vitest";
import { addEntry, call, newWork, uid } from "./helpers";

const put = (id: string, fields: Record<string, unknown>) => call("PUT", `/api/entries/${id}`, fields);

describe("entries", () => {
  it("stores every field and embeds the work", async () => {
    const work = (await call("POST", "/api/works", newWork({ total_chapters: 120 }))).body;
    const id = uid();
    const res = await put(id, {
      work_id: work.id, status: "reading", chapter: 12.5, chapter_label: "12.5 extra", volume: 2, rating: 17,
      started_at: "2026-11-02", rereads: 1, priority: 3, note: "slow start", resume_note: "after the festival",
      tags: ["cozy", "cozy", "art"], updated_at: 5000,
    });
    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(true);
    expect(res.body.entry).toMatchObject({
      id, work_id: work.id, chapter: 12.5, chapter_label: "12.5 extra", rating: 17, tags: ["cozy", "art"],
      title: work.title, kind: "manga", total_chapters: 120, mangabaka_id: work.ext_ids.mangabaka, deleted_at: null,
    });
    expect((await call("GET", `/api/entries/${id}`)).body.id).toBe(id);
  });

  it("validates input", async () => {
    const entry = await addEntry();
    expect((await put(entry.id, { work_id: entry.work_id, status: "finished", updated_at: 2000 })).status).toBe(400);
    expect((await put(entry.id, { work_id: entry.work_id, status: "reading" })).status).toBe(400);
    expect((await put(entry.id, { work_id: entry.work_id, status: "reading", rating: 21, updated_at: 2000 })).status).toBe(400);
    expect((await put(entry.id, { work_id: entry.work_id, status: "reading", started_at: "2nd May", updated_at: 2000 })).status).toBe(400);
  });

  it("keeps the newest write", async () => {
    const entry = await addEntry({ updated_at: 2000 });
    const old = await put(entry.id, { work_id: entry.work_id, status: "dropped", updated_at: 1500 });
    expect(old.body).toMatchObject({ applied: false, entry: { status: "reading", updated_at: 2000 } });
    const newer = await put(entry.id, { work_id: entry.work_id, status: "completed", updated_at: 3000 });
    expect(newer.body).toMatchObject({ applied: true, entry: { status: "completed" } });
  });

  it("allows one live entry per work", async () => {
    const entry = await addEntry();
    const res = await put(uid(), { work_id: entry.work_id, status: "planned", updated_at: 9000 });
    expect(res.status).toBe(409);
    expect(res.body.entry_id).toBe(entry.id);
  });

  it("refuses an entry for a missing work", async () => {
    const res = await put(uid(), { work_id: uid(), status: "planned", updated_at: 1000 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/work/);
  });

  it("moves progress forward only, unless forced", async () => {
    const entry = await addEntry({ chapter: 10, chapter_label: "10 part 1", volume: 2, updated_at: 1000 });
    const progress = (fields: Record<string, unknown>) => call("PUT", `/api/entries/${entry.id}/progress`, fields);

    let res = await progress({ chapter: 11, updated_at: 2000 });
    expect(res.body).toMatchObject({ applied: true, entry: { chapter: 11, chapter_label: null, volume: 2, updated_at: 2000 } });

    res = await progress({ chapter: 8, volume: 1, updated_at: 3000 });
    expect(res.body).toMatchObject({ applied: false, entry: { chapter: 11, volume: 2, updated_at: 2000 } });

    // A higher volume wins even when the chapter doesn't.
    res = await progress({ chapter: 8, volume: 3, updated_at: 3000 });
    expect(res.body).toMatchObject({ applied: true, entry: { chapter: 11, volume: 3 } });

    res = await progress({ chapter: 8, updated_at: 4000, force: true });
    expect(res.body).toMatchObject({ applied: true, entry: { chapter: 8 } });

    // An older clock never applies.
    res = await progress({ chapter: 50, updated_at: 3500 });
    expect(res.body.applied).toBe(false);

    expect((await progress({ updated_at: 5000 })).status).toBe(400);
    expect((await call("PUT", `/api/entries/${uid()}/progress`, { chapter: 1, updated_at: 1 })).status).toBe(404);
  });

  it("deletes into a tombstone that /changes reports", async () => {
    const before = (await call("GET", "/api/changes?since=0")).body.rev;
    const entry = await addEntry({ updated_at: 1000 });

    const stale = await call("DELETE", `/api/entries/${entry.id}?updated_at=500`);
    expect(stale.body.applied).toBe(false);

    const res = await call("DELETE", `/api/entries/${entry.id}`);
    expect(res.body.applied).toBe(true);
    expect(res.body.entry.deleted_at).toBeGreaterThan(1000);
    expect((await call("GET", `/api/entries/${entry.id}`)).status).toBe(404);
    expect((await call("PUT", `/api/entries/${entry.id}/progress`, { chapter: 99, updated_at: 9e12 })).status).toBe(404);

    const list = (await call("GET", "/api/entries")).body;
    expect(list.entries.some((e: { id: string }) => e.id === entry.id)).toBe(false);

    const changes = (await call("GET", `/api/changes?since=${before}`)).body;
    expect(changes.rev).toBe(list.rev);
    const ids = changes.entries.map((e: { id: string }) => e.id);
    expect(ids.filter((id: string) => id === entry.id)).toHaveLength(1);
    expect(changes.entries.find((e: { id: string }) => e.id === entry.id).deleted_at).toBe(res.body.entry.deleted_at);

    // The work is free for a new entry, and a newer write brings the old one back.
    const revived = await put(entry.id, { work_id: entry.work_id, status: "planned", updated_at: Date.now() + 60_000 });
    expect(revived.body).toMatchObject({ applied: true, entry: { deleted_at: null, status: "planned" } });
    expect((await call("DELETE", `/api/entries/${uid()}`)).status).toBe(404);
  });

  it("lists live entries, newest first, with filters", async () => {
    const a = await addEntry({ status: "planned", updated_at: 7000 });
    const b = await addEntry({ status: "planned", updated_at: 8000 });
    const res = await call("GET", "/api/entries?status=planned");
    const ids = res.body.entries.map((e: { id: string }) => e.id);
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
    expect(res.body.entries.every((e: { status: string }) => e.status === "planned")).toBe(true);
    expect((await call("GET", "/api/entries?kind=novel")).body.entries.some((e: { id: string }) => e.id === a.id)).toBe(false);
    expect((await call("GET", "/api/entries?status=nope")).status).toBe(400);
  });

  it("reports a work edit to /changes through its entry", async () => {
    const entry = await addEntry();
    const { rev } = (await call("GET", "/api/changes?since=0")).body;
    await call("PATCH", `/api/works/${entry.work_id}`, { titles: [{ title: "Renamed Garden" }] });
    const changes = (await call("GET", `/api/changes?since=${rev}`)).body;
    expect(changes.entries).toHaveLength(1);
    expect(changes.entries[0]).toMatchObject({ id: entry.id, title: "Renamed Garden" });
  });

  it("requires since on /changes", async () => {
    expect((await call("GET", "/api/changes")).status).toBe(400);
    expect((await call("GET", "/api/changes?since=-1")).status).toBe(400);
  });
});
