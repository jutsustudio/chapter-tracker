import {
  KINDS, PRIORITIES, SOURCE_STATUSES, STATUSES, api, cover, entryBody, h, message, nextClock, options, remember, setTitle, state,
} from "./lib.js";
import { seriesSearch, workFromSeries } from "./mangabaka.js";

const LINKS = {
  mangabaka: (id) => ["MangaBaka", `https://mangabaka.org/${id}`],
  mangaupdates: (id) => ["MangaUpdates", `https://www.mangaupdates.com/series/${id}`],
  mal: (id) => ["MyAnimeList", `https://myanimelist.net/manga/${id}`],
  anilist: (id) => ["AniList", `https://anilist.co/manga/${id}`],
  kitsu: (id) => ["Kitsu", `https://kitsu.app/manga/${id}`],
  anime_planet: (id) => ["Anime-Planet", `https://www.anime-planet.com/manga/${id}`],
  ann: (id) => ["ANN", `https://www.animenewsnetwork.com/encyclopedia/manga.php?id=${id}`],
  shikimori: (id) => ["Shikimori", `https://shikimori.one/mangas/${id}`],
};

// Ratings are stored as 1–20 and shown as 0.5–10, best first.
const RATINGS = Array.from({ length: 20 }, (_, i) => [String(20 - i), String((20 - i) / 2)]);

const orNull = (v) => (v === "" ? null : v);
const num = (v) => (v === "" ? null : Number(v));

export async function entry(main, id) {
  main.replaceChildren(message("Loading…"));
  let e = state.entries.get(id);
  let work;
  try {
    e ??= remember(await api("GET", `/entries/${id}`));
    work = await api("GET", `/works/${e.work_id}`);
  } catch (err) {
    main.replaceChildren(message(err.status === 404 ? "This entry doesn't exist or was deleted." : err.message, "error"), h("a", { href: "#/" }, "Back to the library"));
    return;
  }
  render(main, e, work);
}

function render(main, e, work, note) {
  setTitle(e.title);
  const notice = h("div", {}, note ?? "");
  const show = (text, kind) => notice.replaceChildren(message(text, kind));
  const field = (label, input) => h("label", {}, label, input);

  const f = {
    status: h("select", {}, options(STATUSES, e.status)),
    chapter: h("input", { type: "number", min: 0, step: "any", value: e.chapter ?? "" }),
    chapter_label: h("input", { maxlength: 32, value: e.chapter_label ?? "", placeholder: "like 12.5 extra" }),
    volume: h("input", { type: "number", min: 0, step: "any", value: e.volume ?? "" }),
    rating: h("select", {}, options(RATINGS, e.rating == null ? "" : String(e.rating), "No rating")),
    started_at: h("input", { type: "date", value: e.started_at ?? "" }),
    finished_at: h("input", { type: "date", value: e.finished_at ?? "" }),
    rereads: h("input", { type: "number", min: 0, step: 1, value: e.rereads }),
    priority: h("select", {}, options(Object.fromEntries(PRIORITIES.map((p, i) => [String(i), p])), String(e.priority))),
    tags: h("input", { value: e.tags.join(", "), placeholder: "comma, separated" }),
    resume_note: h("textarea", { rows: 2, maxlength: 2000 }, e.resume_note ?? ""),
    note: h("textarea", { rows: 5, maxlength: 10000 }, e.note ?? ""),
  };

  async function save(ev) {
    ev.preventDefault();
    const body = {
      ...entryBody(e),
      status: f.status.value,
      chapter: num(f.chapter.value),
      chapter_label: orNull(f.chapter_label.value),
      volume: num(f.volume.value),
      rating: num(f.rating.value),
      started_at: orNull(f.started_at.value),
      finished_at: orNull(f.finished_at.value),
      rereads: Number(f.rereads.value || 0),
      priority: Number(f.priority.value),
      tags: f.tags.value.split(",").map((t) => t.trim()).filter(Boolean),
      resume_note: orNull(f.resume_note.value),
      note: orNull(f.note.value),
      updated_at: nextClock(e),
    };
    try {
      const res = await api("PUT", `/entries/${e.id}`, body);
      remember(res.entry);
      render(main, res.entry, work, res.applied
        ? message("Saved.")
        : message("Another device saved a newer version. It's shown now; make your change again.", "error"));
    } catch (err) {
      show(err.message, "error");
    }
  }

  async function remove() {
    if (!confirm(`Delete “${e.title}” from your list?`)) return;
    try {
      remember((await api("DELETE", `/entries/${e.id}`)).entry);
      location.hash = "#/";
    } catch (err) {
      show(err.message, "error");
    }
  }

  // After a work edit the entry carries the new title and cover.
  async function workChanged(updated) {
    const fresh = remember(await api("GET", `/entries/${e.id}`));
    render(main, fresh, updated, message("Saved."));
  }

  const links = Object.entries(work.ext_ids).filter(([p]) => LINKS[p]).map(([p, id]) => {
    const [label, url] = LINKS[p](encodeURIComponent(id));
    return h("a", { href: url, target: "_blank", rel: "noreferrer" }, label);
  });
  const meta = [KINDS[work.kind], SOURCE_STATUSES[work.source_status], work.total_chapters && `${work.total_chapters} chapters`];

  main.replaceChildren(
    h("div", { class: "head" },
      cover(work.cover_url, e.title, "large"),
      h("div", {},
        h("h1", {}, e.title),
        h("p", { class: "muted" }, meta.filter(Boolean).join(" · ")),
        work.titles.length > 1
          ? h("details", {}, h("summary", {}, `All titles (${work.titles.length})`),
            h("ul", { class: "titles" }, work.titles.map((t) => h("li", {}, t.title, t.lang ? h("span", { class: "muted small" }, ` ${t.lang}`) : null))))
          : null,
        links.length ? h("p", { class: "links" }, links) : null,
      )),
    notice,
    h("form", { class: "panel form grid", onsubmit: save },
      field("Status", f.status),
      field("Chapter", f.chapter),
      field("Chapter label", f.chapter_label),
      field("Volume", f.volume),
      field("Rating", f.rating),
      field("Priority", f.priority),
      field("Started", f.started_at),
      field("Finished", f.finished_at),
      field("Rereads", f.rereads),
      h("label", { class: "span-3" }, "Tags", f.tags),
      h("label", { class: "wide" }, "Where I stopped", f.resume_note),
      h("label", { class: "wide" }, "Note", f.note),
      h("div", { class: "form-actions" },
        h("button", { class: "primary" }, "Save"),
        h("button", { type: "button", class: "danger", onclick: remove }, "Delete")),
    ),
    editWork(work, workChanged, show),
    e.mangabaka_id == null ? linkSeries(work, e, workChanged, show) : null,
  );
}

function editWork(work, done, show) {
  const kind = h("select", {}, options(KINDS, work.kind));
  const total = h("input", { type: "number", min: 0, step: "any", value: work.total_chapters ?? "" });
  const status = h("select", {}, options(SOURCE_STATUSES, work.source_status));
  const coverUrl = h("input", { type: "url", value: work.cover_url ?? "", placeholder: "https://…" });
  const rows = h("div", { class: "title-rows" });
  const addRow = (t = {}) => {
    const row = h("div", { class: "row title-row" },
      h("input", { class: "lang", value: t.lang ?? "", placeholder: "lang", maxlength: 16, "aria-label": "Language" }),
      h("input", { class: "grow", value: t.title ?? "", maxlength: 500, "aria-label": "Title" }),
      h("button", { type: "button", "aria-label": "Remove title", onclick: () => row.remove() }, "×"));
    row.primary = Boolean(t.is_primary);
    row.trait = t.trait ?? null;
    rows.append(row);
  };
  work.titles.forEach(addRow);

  async function submit(ev) {
    ev.preventDefault();
    const titles = [...rows.children].map((row) => {
      const [lang, title] = row.querySelectorAll("input");
      return { title: title.value, lang: orNull(lang.value.trim()), trait: row.trait, is_primary: row.primary };
    }).filter((t) => t.title.trim());
    try {
      await done(await api("PATCH", `/works/${work.id}`, {
        kind: kind.value,
        total_chapters: num(total.value),
        source_status: status.value,
        cover_url: orNull(coverUrl.value.trim()),
        titles,
      }));
    } catch (err) {
      show(err.message, "error");
    }
  }

  return h("details", { class: "panel" },
    h("summary", {}, "Edit series details"),
    h("form", { class: "form grid cols-3", onsubmit: submit },
      h("label", {}, "Type", kind),
      h("label", {}, "Chapters in total", total),
      h("label", {}, "Release status", status),
      h("label", { class: "wide" }, "Cover URL", coverUrl),
      h("fieldset", {}, h("legend", {}, "Titles"), rows, h("button", { type: "button", onclick: () => addRow() }, "Add title")),
      h("div", { class: "form-actions" }, h("button", { class: "primary" }, "Save series")),
    ));
}

// Entries added by hand or imported can be matched to MangaBaka later for covers, titles and links.
function linkSeries(work, e, done, show) {
  const search = seriesSearch({
    initial: e.title,
    actions: (s) => h("button", {
      type: "button",
      async onclick() {
        try {
          await done(await api("PATCH", `/works/${work.id}`, workFromSeries(s)));
        } catch (err) {
          show(err.status === 409 ? "Another entry in your list is already linked to this series." : err.message, "error");
        }
      },
    }, "Link"),
  });
  // Searches only when opened: MangaBaka allows 30 searches a minute.
  let searched = false;
  const ontoggle = (ev) => {
    if (ev.target.open && !searched) search.refresh();
    searched = true;
  };
  return h("details", { class: "panel", ontoggle }, h("summary", {}, "Link to MangaBaka"), search.node);
}
