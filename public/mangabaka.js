// MangaBaka (https://mangabaka.org) search, called straight from the browser: its API allows
// any origin, and 30 searches a minute per IP stay with each reader instead of one shared Worker.
import { KINDS, SOURCE_STATUSES, h, cover, message, state } from "./lib.js";

const API = "https://api.mangabaka.org/v1";
const RATINGS = ["safe", "suggestive", "erotica", "pornographic"];
const PROVIDERS = {
  anilist: "anilist",
  anime_planet: "anime_planet",
  anime_news_network: "ann",
  kitsu: "kitsu",
  manga_updates: "mangaupdates",
  my_anime_list: "mal",
  shikimori: "shikimori",
};

export async function searchSeries(q, type, page) {
  const params = new URLSearchParams({ q, limit: "20", page: String(page) });
  if (type) params.set("type", type);
  for (const r of state.settings.show_adult ? RATINGS : RATINGS.slice(0, 2)) params.append("content_rating", r);
  let res;
  try {
    res = await fetch(`${API}/series/search?${params}`);
  } catch {
    throw new Error("MangaBaka is unreachable. Check the connection and try again.");
  }
  if (res.status === 429) throw new Error("MangaBaka allows 30 searches a minute. Wait a moment and try again.");
  if (!res.ok) throw new Error(`MangaBaka answered with HTTP ${res.status}.`);
  const body = await res.json();
  return { series: body.data ?? [], more: Boolean(body.pagination?.next) };
}

const https = (url) => (typeof url === "string" && url.startsWith("https://") ? url : null);

/** Maps a MangaBaka series to the work this tracker stores. */
export function workFromSeries(s) {
  const ext_ids = { mangabaka: s.id };
  for (const [name, key] of Object.entries(PROVIDERS)) {
    const id = s.source?.[name]?.id;
    if (id != null && String(id).length > 0 && String(id).length <= 64) ext_ids[key] = id;
  }
  return {
    kind: s.type in KINDS ? s.type : "other",
    content_rating: RATINGS.includes(s.content_rating) ? s.content_rating : "safe",
    original_lang: s.original_language?.length <= 16 ? s.original_language : null,
    source_status: s.status in SOURCE_STATUSES ? s.status : "unknown",
    total_chapters: Number(s.total_chapters) || null,
    cover_url: https(s.cover?.x250?.x2) ?? https(s.cover?.raw?.url),
    titles: titlesOf(s),
    ext_ids,
  };
}

// The main title first, then per-language primary titles, then official ones. MangaBaka can list
// dozens; the tracker keeps up to 50.
function titlesOf(s) {
  const rank = (t) => (t.is_primary ? 0 : t.traits?.includes("official") ? 1 : 2);
  const main = s.titles?.find((t) => t.title === s.title);
  const all = [{ title: s.title, lang: main?.language ?? null, trait: main?.traits?.[0] ?? null, is_primary: true }];
  for (const t of [...(s.titles ?? [])].sort((a, b) => rank(a) - rank(b))) {
    all.push({ title: t.title, lang: t.language ?? null, trait: t.traits?.[0] ?? null, is_primary: false });
  }
  const seen = new Set();
  return all
    .filter((t) => {
      const key = `${t.lang}\n${t.title}`;
      if (typeof t.title !== "string" || !t.title.trim() || t.title.length > 500 || seen.has(key)) return false;
      if ((t.lang?.length ?? 0) > 16) t.lang = null;
      if ((t.trait?.length ?? 0) > 32) t.trait = null;
      seen.add(key);
      return true;
    })
    .slice(0, 50);
}

function seriesRow(s, actions) {
  const meta = [KINDS[s.type] ?? s.type, s.year, SOURCE_STATUSES[s.status] ?? s.status, s.total_chapters && `${s.total_chapters} ch.`];
  return h("li", { class: "series" },
    cover(https(s.cover?.x150?.x2) ?? https(s.cover?.raw?.url), s.title, "small"),
    h("div", { class: "grow" },
      h("a", { class: "title", href: `https://mangabaka.org/${s.id}`, target: "_blank", rel: "noreferrer" }, s.title),
      s.native_title && s.native_title !== s.title ? h("div", { class: "muted" }, s.native_title) : null,
      h("div", { class: "muted small" }, meta.filter(Boolean).join(" · ")),
    ),
    h("div", { class: "actions" }, actions(s)),
  );
}

/**
 * A MangaBaka search box with paged results. actions(series) returns the buttons for a row;
 * skip(series) hides a row.
 */
export function seriesSearch({ initial = "", actions, skip = () => false, extra = null }) {
  const input = h("input", { type: "search", placeholder: "Search MangaBaka", value: initial, "aria-label": "Search" });
  const type = h("select", { "aria-label": "Type" }, h("option", { value: "" }, "Any type"), Object.entries(KINDS).map(([v, l]) => h("option", { value: v }, l)));
  const results = h("ul", { class: "results" });
  const status = h("div");
  const more = h("button", { type: "button", class: "more", hidden: true }, "More results");
  let query = 0;
  let page = 1;
  let timer;

  async function run(append) {
    const q = input.value.trim();
    const mine = ++query;
    if (!append) {
      page = 1;
      results.replaceChildren();
      more.hidden = true;
    }
    if (!q) return status.replaceChildren();
    status.replaceChildren(message("Searching…"));
    try {
      const found = await searchSeries(q, type.value, page);
      if (mine !== query) return;
      const shown = found.series.filter((s) => !skip(s));
      results.append(...shown.map((s) => seriesRow(s, actions)));
      more.hidden = !found.more;
      status.replaceChildren(results.childElementCount ? "" : message(found.series.length ? "Every match is already in your list." : "Nothing found."));
    } catch (err) {
      if (mine === query) status.replaceChildren(message(err.message, "error"));
    }
  }

  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => run(false), 400);
  };
  input.addEventListener("input", later);
  type.addEventListener("change", () => run(false));
  more.addEventListener("click", () => {
    page++;
    run(true);
  });
  return {
    node: h("div", { class: "search" }, h("div", { class: "row" }, input, type), extra, status, results, more),
    refresh: () => run(false),
  };
}
