import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { body, rawJson, required, router, text, type AppEnv, type Bindings } from "./http";
import { queryJson } from "./sql";

const COOKIE = "session"; // sent as __Host-session
const COOKIE_OPTIONS = { prefix: "host", path: "/", secure: true, httpOnly: true, sameSite: "Strict" } as const;
const SESSION_SECONDS = 30 * 86_400;
const HOUR = 3_600_000;

const encoder = new TextEncoder();
const sha256 = (s: string) => crypto.subtle.digest("SHA-256", encoder.encode(s));
const hex = (bytes: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

let sessionKey: string | null = null;

/**
 * The cookie is signed with a random key from the database plus the password: a leaked
 * cookie can't be brute-forced offline into the password, and a new password signs everyone out.
 */
async function cookieSecret(env: Bindings): Promise<string | null> {
  if (!env.TRACKER_PASSWORD) return null;
  sessionKey ??= await env.DB.prepare("SELECT value FROM meta WHERE key = 'session_key'").first<string>("value");
  if (!sessionKey) throw new Error("meta.session_key is missing: apply the D1 migrations");
  return `${sessionKey}:${env.TRACKER_PASSWORD}`;
}

const NO_PASSWORD = { error: "TRACKER_PASSWORD is not set on this Worker" };

export const session = router()
  .post("/", async (c) => {
    const secret = await cookieSecret(c.env);
    if (!secret) return c.json(NO_PASSWORD, 503);
    const given = (await body(c)).password;
    const [a, b] = await Promise.all([sha256(String(given ?? "")), sha256(c.env.TRACKER_PASSWORD!)]);
    if (typeof given !== "string" || !crypto.subtle.timingSafeEqual(a, b)) {
      return c.json({ error: "wrong password" }, 401);
    }
    const expires = Date.now() + SESSION_SECONDS * 1000;
    await setSignedCookie(c, COOKIE, String(expires), secret, { ...COOKIE_OPTIONS, maxAge: SESSION_SECONDS });
    return c.body(null, 204);
  })
  .delete("/", (c) => {
    deleteCookie(c, COOKIE, COOKIE_OPTIONS);
    return c.body(null, 204);
  });

/** Lets a request through with a valid Bearer token or session cookie. */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header("authorization");
  if (header?.startsWith("Bearer ")) {
    const row = await c.env.DB.prepare("SELECT id, last_used_at FROM token WHERE hash = ?1")
      .bind(hex(await sha256(header.slice(7).trim())))
      .first<{ id: string; last_used_at: number | null }>();
    if (!row) return c.json({ error: "invalid token" }, 401);
    const now = Date.now();
    if (!row.last_used_at || now - row.last_used_at > HOUR) {
      c.executionCtx.waitUntil(
        c.env.DB.prepare("UPDATE token SET last_used_at = ?1 WHERE id = ?2").bind(now, row.id).run(),
      );
    }
    c.set("via", "token");
    return next();
  }
  const secret = await cookieSecret(c.env);
  if (!secret) return c.json(NO_PASSWORD, 503);
  const expires = await getSignedCookie(c, secret, COOKIE, "host");
  if (!expires || Number(expires) < Date.now()) return c.json({ error: "sign in required" }, 401);
  c.set("via", "session");
  return next();
});

// Tokens are for apps; only the web session may list, create or revoke them.
export const tokens = router()
  .use(async (c, next) => {
    if (c.get("via") !== "session") return c.json({ error: "tokens are managed from the web interface" }, 403);
    await next();
  })
  .get("/", async (c) => {
    const json = await queryJson(c.env.DB.prepare(
      `SELECT json_group_array(json_object('id', id, 'name', name, 'created_at', created_at, 'last_used_at', last_used_at)
         ORDER BY created_at DESC) AS json FROM token`,
    ));
    return rawJson(c, json ?? "[]");
  })
  .post("/", async (c) => {
    const name = required(text((await body(c)).name, "name", 64), "name");
    const token = `ct_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    const row = { id: crypto.randomUUID(), name, created_at: Date.now(), last_used_at: null };
    await c.env.DB.prepare("INSERT INTO token (id, name, hash, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(row.id, name, hex(await sha256(token)), row.created_at)
      .run();
    return c.json({ ...row, token }, 201);
  })
  .delete("/:id", async (c) => {
    const { meta } = await c.env.DB.prepare("DELETE FROM token WHERE id = ?1").bind(c.req.param("id")).run();
    return meta.changes ? c.body(null, 204) : c.json({ error: "token not found" }, 404);
  });
