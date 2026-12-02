import { KINDS, STATUSES, api, h, message, options, pref, remember, savePref, state } from "./lib.js";
import { seriesSearch, workFromSeries } from "./mangabaka.js";

const inList = () => new Map([...state.entries.values()].filter((e) => e.mangabaka_id != null).map((e) => [String(e.mangabaka_id), e.id]));

/** Creates the entry for a work, or finds the one it already has. */
async function addEntry(work, status) {
  if (work.entry_id) return work.entry_id;
  try {
    const res = await api("PUT", `/entries/${crypto.randomUUID()}`, { work_id: work.id, status, updated_at: Date.now() });
    return remember(res.entry).id;
  } catch (err) {
    if (err.status === 409 && err.body?.entry_id) return err.body.entry_id;
    throw err;
  }
}

const openLink = (id) => h("a", { class: "button in-list", href: `#/entry/${id}` }, "In list");

export function add(main) {
  let mine = inList();
  const notice = h("div");
  const hide = h("input", { type: "checkbox", checked: pref("hideInList", false), onchange: (ev) => { savePref("hideInList", ev.target.checked); search.refresh(); } });

  async function pick(series, status, cell) {
    cell.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      const { work } = await api("POST", "/works/resolve", workFromSeries(series));
      const id = await addEntry(work, status);
      mine = inList();
      cell.replaceChildren(openLink(id));
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
      cell.querySelectorAll("button").forEach((b) => (b.disabled = false));
    }
  }

  const search = seriesSearch({
    skip: (s) => hide.checked && mine.has(String(s.id)),
    actions(s) {
      const id = mine.get(String(s.id));
      if (id) return openLink(id);
      const cell = h("span", { class: "row" });
      cell.append(
        h("button", { type: "button", onclick: () => pick(s, "reading", cell) }, "Reading"),
        h("button", { type: "button", onclick: () => pick(s, "planned", cell) }, "Plan"),
      );
      return cell;
    },
    extra: h("label", { class: "check" }, hide, "Hide titles in my list"),
  });

  main.replaceChildren(h("div", { class: "narrow" },
    h("h1", {}, "Add a series"),
    h("p", { class: "lead" }, "Find it on MangaBaka and add it as Reading or Plan. Titles, cover and links come with it."),
    notice,
    search.node,
    ownForm(notice),
  ));
  main.querySelector("input[type=search]").focus();
}

// For series MangaBaka doesn't have, like a web novel from a small site.
function ownForm(notice) {
  const title = h("input", { required: true, maxlength: 500, name: "title" });
  const kind = h("select", { name: "kind" }, options(KINDS, "manga"));
  const total = h("input", { type: "number", min: 0, step: "any", name: "total" });
  const status = h("select", { name: "status" }, options(STATUSES, "reading"));

  async function submit(ev) {
    ev.preventDefault();
    try {
      const work = await api("POST", "/works", {
        kind: kind.value,
        titles: [{ title: title.value, is_primary: true }],
        total_chapters: total.value === "" ? null : Number(total.value),
      });
      location.hash = `#/entry/${await addEntry(work, status.value)}`;
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }

  return h("details", { class: "panel add-own" },
    h("summary", {}, "Not on MangaBaka? Add it yourself"),
    h("form", { class: "form grid cols-3", onsubmit: submit },
      h("label", { class: "wide" }, "Title", title),
      h("label", {}, "Type", kind),
      h("label", {}, "Chapters in total", total),
      h("label", {}, "Status", status),
      h("div", { class: "form-actions" }, h("button", { class: "primary" }, "Add to list")),
    ));
}
