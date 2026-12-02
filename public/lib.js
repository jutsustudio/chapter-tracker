// Shared helpers: DOM building, API calls and the in-memory library.

/** Builds an element. Strings become text nodes, so nothing here parses HTML. */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  const late = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "value" || key === "checked") late[key] = value; // a select takes its value after its options
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  Object.assign(el, late);
  return el;
}

export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function api(method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, init);
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && path !== "/session") window.dispatchEvent(new Event("signedout"));
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`, data);
  return data;
}

export const STATUSES = { reading: "Reading", planned: "Plan to read", completed: "Completed", paused: "Paused", dropped: "Dropped" };
export const KINDS = { manga: "Manga", manhwa: "Manhwa", manhua: "Manhua", novel: "Novel", oel: "OEL", other: "Other" };
export const SOURCE_STATUSES = { releasing: "Releasing", completed: "Completed", hiatus: "Hiatus", cancelled: "Cancelled", upcoming: "Upcoming", unknown: "Unknown" };
export const PRIORITIES = ["None", "Low", "Medium", "High"];

/** Every live entry, loaded once and kept current from write responses. */
export const state = { entries: new Map(), settings: { show_adult: false, title_lang: null } };

export async function loadAll() {
  const [settings, list] = await Promise.all([api("GET", "/settings"), api("GET", "/entries")]);
  state.settings = settings;
  state.entries = new Map(list.entries.map((e) => [e.id, e]));
}

export function remember(entry) {
  if (entry.deleted_at) state.entries.delete(entry.id);
  else state.entries.set(entry.id, entry);
  return entry;
}

const ADULT = new Set(["erotica", "pornographic"]);
export const visible = (item) => state.settings.show_adult || !ADULT.has(item.content_rating);

/** A write's clock: now, but always after the version it replaces, even if this device's clock is behind. */
export const nextClock = (entry) => Math.max(Date.now(), (entry?.updated_at ?? 0) + 1);

/** The fields of a full PUT, from a stored entry. */
export function entryBody(e) {
  const { work_id, status, chapter, chapter_label, volume, rating, started_at, finished_at, rereads, priority, note, resume_note, tags } = e;
  return { work_id, status, chapter, chapter_label, volume, rating, started_at, finished_at, rereads, priority, note, resume_note, tags };
}

export function progressText(e) {
  const parts = [];
  if (e.volume != null) parts.push(`Vol. ${e.volume}`);
  if (e.chapter_label || e.chapter != null) parts.push(`Ch. ${e.chapter_label ?? e.chapter}`);
  let text = parts.join(" · ") || "Not started";
  if (e.total_chapters) text += ` / ${e.total_chapters}`;
  return text;
}

export const ratingText = (rating) => (rating == null ? "" : `★ ${rating / 2}`);

/** Runs fn over items, a few at a time. Returns the number that failed. */
export async function pool(items, limit, fn) {
  const queue = [...items];
  let failed = 0;
  const worker = async () => {
    while (queue.length) {
      try {
        await fn(queue.shift());
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
  return failed;
}

export function cover(url, title, size) {
  return url
    ? h("img", { class: `cover ${size}`, src: url, alt: "", loading: "lazy", decoding: "async" })
    : h("div", { class: `cover ${size} blank`, "aria-hidden": "true" }, (title ?? "?").trim().charAt(0));
}

/** Names the browser tab after the page; history and bookmarks keep it. */
export const setTitle = (page) => (document.title = page ? `${page} · chapter-tracker` : "chapter-tracker");

export function message(text, kind = "info") {
  return h("p", { class: `message ${kind}`, role: kind === "error" ? "alert" : "status" }, text);
}

/** Reads a per-viewer preference; storage can be blocked, so failures fall back to the default. */
export function pref(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(`ct.${key}`)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function savePref(key, value) {
  try {
    localStorage.setItem(`ct.${key}`, JSON.stringify(value));
  } catch {
    // Not saved: the page works the same without it.
  }
}

export function options(map, selected, empty) {
  return [
    empty !== undefined ? h("option", { value: "" }, empty) : null,
    ...(Array.isArray(map) ? map : Object.entries(map)).map(([value, label]) => h("option", { value, selected: value === selected }, label)),
  ];
}
