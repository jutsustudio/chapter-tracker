import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export type Bindings = { DB: D1Database; TRACKER_PASSWORD?: string };
export type AppEnv = { Bindings: Bindings; Variables: { via: "session" | "token" } };

export const router = () => new Hono<AppEnv>();

export class BadRequest extends Error {}

export function fail(message: string): never {
  throw new BadRequest(message);
}

/** Sends JSON that SQLite already built, without parsing it in the Worker. */
export function rawJson(c: Context, body: string, status: ContentfulStatusCode = 200) {
  return c.body(body, status, { "content-type": "application/json; charset=utf-8" });
}

/** Which constraint a D1 error broke, read from its message. */
export function constraint(err: unknown): "unique" | "foreign_key" | null {
  const message = err instanceof Error ? `${err.message} ${String(err.cause ?? "")}` : String(err);
  if (message.includes("UNIQUE constraint failed")) return "unique";
  if (message.includes("FOREIGN KEY constraint failed")) return "foreign_key";
  return null;
}

// Validators return undefined for a missing field and null for an explicit null,
// so PATCH can tell "leave as is" from "clear".
export type Obj = Record<string, unknown>;
type Opt<T> = T | null | undefined;

export async function body(c: Context): Promise<Obj> {
  let value: unknown;
  try {
    value = await c.req.json();
  } catch {
    fail("body must be JSON");
  }
  return object(value, "body");
}

export function object(v: unknown, name: string): Obj {
  if (v === null || typeof v !== "object" || Array.isArray(v)) fail(`${name} must be an object`);
  return v as Obj;
}

export function list(v: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(v)) fail(`${name} must be an array`);
  if (v.length > max) fail(`${name} has more than ${max} items`);
  return v;
}

export function required<T>(v: Opt<T>, name: string): T {
  if (v === undefined || v === null) fail(`${name} is required`);
  return v;
}

export function text(v: unknown, name: string, max: number): Opt<string> {
  if (v === undefined || v === null) return v;
  if (typeof v !== "string") fail(`${name} must be a string`);
  const s = v.trim();
  if (s.length > max) fail(`${name} is longer than ${max} characters`);
  return s === "" ? null : s;
}

export function number(v: unknown, name: string, min: number, max: number, integer = false): Opt<number> {
  if (v === undefined || v === null) return v;
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
    fail(`${name} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}`);
  }
  return v;
}

export function bool(v: unknown, name: string): Opt<boolean> {
  if (v === undefined || v === null) return v;
  if (typeof v !== "boolean") fail(`${name} must be true or false`);
  return v;
}

export function oneOf<T extends string>(v: unknown, name: string, values: readonly T[]): Opt<T> {
  if (v === undefined || v === null) return v;
  if (!values.includes(v as T)) fail(`${name} must be one of: ${values.join(", ")}`);
  return v as T;
}

export function date(v: unknown, name: string): Opt<string> {
  const s = text(v, name, 10);
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) fail(`${name} must be YYYY-MM-DD`);
  return s;
}

export function id(v: unknown, name: string): Opt<string> {
  if (v === undefined || v === null) return v;
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) fail(`${name} must be 1-64 letters, digits, - or _`);
  return v;
}

/** A non-negative integer query parameter, or undefined when it is missing. */
export function intQuery(v: string | undefined, name: string): number | undefined {
  if (v === undefined || v === "") return undefined;
  if (!/^\d{1,15}$/.test(v)) fail(`${name} must be a non-negative integer`);
  return Number(v);
}
