import { describe, expect, it } from "vitest";
import { PASSWORD, call, signIn } from "./helpers";

describe("auth", () => {
  it("serves /version without auth and guards everything else", async () => {
    expect((await call("GET", "/api/version", undefined, "none")).body).toEqual({ api: 1, name: "chapter-tracker" });
    expect((await call("GET", "/api/entries", undefined, "none")).status).toBe(401);
  });

  it("rejects a wrong password", async () => {
    const res = await call("POST", "/api/session", { password: "nope" }, "none");
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("signs in with a host-only, HTTP-only, strict cookie", async () => {
    const res = await call("POST", "/api/session", { password: PASSWORD }, "none");
    expect(res.status).toBe(204);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\//);
    expect((await call("GET", "/api/entries", undefined, { cookie: cookie.split(";")[0] })).status).toBe(200);
  });

  it("rejects a forged cookie", async () => {
    const [name, value] = (await signIn()).split("=");
    const forged = `${name}=${String(Date.now() + 1e9)}.${decodeURIComponent(value).split(".")[1]}`;
    expect((await call("GET", "/api/entries", undefined, { cookie: forged })).status).toBe(401);
  });

  it("signs out", async () => {
    const res = await call("DELETE", "/api/session", undefined, "none");
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-session=;.*Max-Age=0/);
  });

  it("creates, uses and revokes tokens", async () => {
    const created = await call("POST", "/api/tokens", { name: "Mangaki on iPad" });
    expect(created.status).toBe(201);
    const { id, token } = created.body;
    expect(token).toMatch(/^ct_[0-9a-f]{64}$/);

    const listed = await call("GET", "/api/tokens");
    expect(listed.body.find((t: { id: string }) => t.id === id)).toMatchObject({ name: "Mangaki on iPad" });
    expect(JSON.stringify(listed.body)).not.toContain(token);

    expect((await call("GET", "/api/entries", undefined, { token })).status).toBe(200);
    // A token can't mint more tokens.
    expect((await call("GET", "/api/tokens", undefined, { token })).status).toBe(403);
    expect((await call("POST", "/api/tokens", { name: "x" }, { token })).status).toBe(403);

    expect((await call("DELETE", `/api/tokens/${id}`)).status).toBe(204);
    expect((await call("GET", "/api/entries", undefined, { token })).status).toBe(401);
    expect((await call("DELETE", `/api/tokens/${id}`)).status).toBe(404);
  });

  it("rejects an unknown token", async () => {
    expect((await call("GET", "/api/entries", undefined, { token: "ct_nope" })).status).toBe(401);
  });
});
