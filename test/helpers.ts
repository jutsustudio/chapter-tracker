import { exports } from "cloudflare:workers";

export const PASSWORD = "test-password";

type Auth = "session" | "none" | { token: string } | { cookie: string };
// Response bodies are JSON of any shape; tests read the fields they check.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Res = { status: number; headers: Headers; body: any };

export async function call(method: string, path: string, body?: unknown, auth: Auth = "session"): Promise<Res> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (auth === "session") headers.cookie = await signIn();
  else if (auth !== "none") {
    if ("token" in auth) headers.authorization = `Bearer ${auth.token}`;
    else headers.cookie = auth.cookie;
  }
  const res = await exports.default.fetch(
    new Request(`https://tracker.test${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  const text = await res.text();
  const json = res.headers.get("content-type")?.includes("application/json") && text;
  return { status: res.status, headers: res.headers, body: json ? JSON.parse(text) : text };
}

let cookie: string | undefined;

/** The `name=value` part of a fresh session cookie. */
export async function signIn(): Promise<string> {
  if (cookie) return cookie;
  const res = await call("POST", "/api/session", { password: PASSWORD }, "none");
  if (res.status !== 204) throw new Error(`sign in failed: ${res.status}`);
  cookie = res.headers.get("set-cookie")!.split(";")[0];
  return cookie;
}

let counter = 0;
export const uid = () => `t${(counter++).toString(36)}${crypto.randomUUID().slice(0, 8)}`;

export function newWork(fields: Record<string, unknown> = {}) {
  return {
    kind: "manga",
    titles: [{ title: `Lantern Garden ${uid()}`, lang: "en", is_primary: true }],
    ext_ids: { mangabaka: uid() },
    ...fields,
  };
}

/** A new work with a reading entry on it, returned as the entry. */
export async function addEntry(fields: Record<string, unknown> = {}) {
  const work = await call("POST", "/api/works", newWork());
  const res = await call("PUT", `/api/entries/${uid()}`, { work_id: work.body.id, status: "reading", updated_at: 1000, ...fields });
  if (res.status !== 200) throw new Error(`add entry failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.entry;
}
