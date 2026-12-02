import {
  KINDS, PRIORITIES, STATUSES, api, cover, entryBody, h, message, nextClock, options, pool, pref, progressText,
  ratingText, remember, savePref, state, visible,
} from "./lib.js";

const SORTS = { updated: "Last updated", title: "Title", rating: "Rating", priority: "Priority" };
const LAYOUTS = { grid: "Grid", list: "List" };
const view = { status: "reading", kind: "", q: "", sort: "updated", layout: "grid", ...pref("library", {}), selecting: false, selected: new Set() };

const compare = {
  updated: (a, b) => b.updated_at - a.updated_at,
  title: (a, b) => a.title.localeCompare(b.title),
  rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || b.updated_at - a.updated_at,
  priority: (a, b) => b.priority - a.priority || b.updated_at - a.updated_at,
};

export function library(main) {
  // Select mode ends when the reader leaves the library.
  view.selecting = false;
  view.selected.clear();
  const save = () => savePref("library", { status: view.status, kind: view.kind, sort: view.sort, layout: view.layout });
  const items = h("ul", { class: "library" });
  const tabs = h("div", { class: "tabs", role: "tablist" });
  const bar = h("div", { class: "bulk", hidden: true });
  const notice = h("div");

  function inKind() {
    return [...state.entries.values()].filter((e) => visible(e) && (!view.kind || e.kind === view.kind));
  }

  function renderTabs(all) {
    const count = (s) => all.filter((e) => !s || e.status === s).length;
    tabs.replaceChildren(...[["", "All"], ...Object.entries(STATUSES)].map(([value, label]) =>
      h("button", { type: "button", role: "tab", "aria-selected": String(view.status === value), onclick: () => { view.status = value; save(); render(); } },
        label, " ", h("span", { class: "count" }, count(value)))));
  }

  function card(e) {
    const plus = h("button", { type: "button", class: "plus", title: "Read the next chapter", onclick: (ev) => { ev.preventDefault(); next(e, li); } }, "+1");
    const check = view.selecting
      ? h("input", { type: "checkbox", class: "pick", checked: view.selected.has(e.id), "aria-label": `Select ${e.title}`, onchange: (ev) => { ev.target.checked ? view.selected.add(e.id) : view.selected.delete(e.id); renderBar(); } })
      : null;
    const li = h("li", { class: "item" },
      check,
      h("a", { href: `#/entry/${e.id}`, class: "open" },
        cover(e.cover_url, e.title, view.layout === "grid" ? "large" : "small"),
        h("div", { class: "info" },
          h("div", { class: "title" }, e.title),
          h("div", { class: "muted small" }, progressText(e)),
          h("div", { class: "muted small" }, [view.status ? null : STATUSES[e.status], KINDS[e.kind], ratingText(e.rating), e.priority ? `${PRIORITIES[e.priority]} priority` : null].filter(Boolean).join(" · ")),
        )),
      e.status === "reading" && !view.selecting ? plus : null);
    return li;
  }

  async function next(e, li) {
    try {
      const res = await api("PUT", `/entries/${e.id}/progress`, { chapter: Math.floor(e.chapter ?? 0) + 1, updated_at: nextClock(e) });
      li.replaceWith(card(remember(res.entry)));
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }

  function renderItems(all) {
    const q = view.q.trim().toLowerCase();
    const shown = all.filter((e) => (!view.status || e.status === view.status) && (!q || e.title.toLowerCase().includes(q)));
    shown.sort(compare[view.sort]);
    items.className = `library ${view.layout}`;
    items.replaceChildren(...shown.map(card));
    if (!shown.length) {
      items.append(h("li", { class: "empty" }, state.entries.size ? "Nothing here." : h("span", {}, "Your list is empty. ", h("a", { href: "#/add" }, "Add a series"), " or import a file in ", h("a", { href: "#/settings" }, "Settings"), ".")));
    }
  }

  function renderBar() {
    bar.hidden = !view.selecting;
    const n = view.selected.size;
    const move = h("select", { "aria-label": "Move selected to", disabled: !n, onchange: (ev) => bulk("status", ev.target.value) }, options(STATUSES, "", "Move to…"));
    bar.replaceChildren(
      h("span", {}, `${n} selected`),
      move,
      h("button", { type: "button", class: "danger", disabled: !n, onclick: () => bulk("delete") }, "Delete"),
      h("button", { type: "button", onclick: () => { view.selecting = false; view.selected.clear(); render(); } }, "Done"),
    );
  }

  async function bulk(action, status) {
    const ids = [...view.selected].filter((id) => state.entries.has(id));
    if (!ids.length || (action === "status" && !status)) return;
    if (action === "delete" && !confirm(`Delete ${ids.length} ${ids.length === 1 ? "entry" : "entries"}? This can't be undone here.`)) return;
    notice.replaceChildren(message("Saving…"));
    const failed = await pool(ids, 4, async (id) => {
      const e = state.entries.get(id);
      const res = action === "delete"
        ? await api("DELETE", `/entries/${id}`)
        : await api("PUT", `/entries/${id}`, { ...entryBody(e), status, updated_at: nextClock(e) });
      remember(res.entry);
    });
    view.selected.clear();
    render();
    notice.replaceChildren(failed ? message(`${failed} of ${ids.length} failed. Try again.`, "error") : "");
  }

  function render() {
    const all = inKind();
    renderTabs(all);
    renderItems(all);
    renderBar();
    for (const [value, button] of layouts) button.setAttribute("aria-pressed", String(view.layout === value));
    select.setAttribute("aria-pressed", String(view.selecting));
  }

  const layouts = Object.entries(LAYOUTS).map(([value, label]) =>
    [value, h("button", { type: "button", onclick: () => { view.layout = value; save(); render(); } }, label)]);
  const select = h("button", { type: "button", onclick: () => { view.selecting = !view.selecting; view.selected.clear(); render(); } }, "Select");
  const search = h("input", { type: "search", placeholder: "Filter by title", value: view.q, "aria-label": "Filter by title", oninput: (ev) => { view.q = ev.target.value; renderItems(inKind()); } });
  const tools = h("div", { class: "row tools" },
    search,
    h("select", { "aria-label": "Type", onchange: (ev) => { view.kind = ev.target.value; save(); render(); } }, options(KINDS, view.kind, "All types")),
    h("select", { "aria-label": "Sort", onchange: (ev) => { view.sort = ev.target.value; save(); render(); } }, options(SORTS, view.sort)),
    h("div", { class: "segmented", role: "group", "aria-label": "Layout" }, layouts.map(([, button]) => button)),
    select,
  );

  main.replaceChildren(tabs, tools, notice, bar, items);
  render();
}
