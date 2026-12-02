import { api, h, loadAll, message, options, state } from "./lib.js";

// Codes as MangaBaka writes them. With no choice, titles show in English.
const LANGS = {
  ja: "Japanese",
  "ja-Latn": "Japanese, romanized",
  ko: "Korean",
  "ko-Latn": "Korean, romanized",
  zh: "Chinese",
  "zh-Hant": "Chinese, traditional",
  "zh-Latn": "Chinese, romanized",
  de: "German",
  es: "Spanish",
  "es-la": "Spanish, Latin America",
  fr: "French",
  id: "Indonesian",
  it: "Italian",
  pl: "Polish",
  pt: "Portuguese",
  "pt-br": "Portuguese, Brazil",
  ru: "Russian",
  th: "Thai",
  tr: "Turkish",
  uk: "Ukrainian",
  vi: "Vietnamese",
};
// The server takes up to 1000 works and 1000 entries per request.
const CHUNK_WORKS = 500;
const CHUNK_ENTRIES = 1000;

export function settings(main, _arg, signOut) {
  main.replaceChildren(h("div", { class: "narrow" },
    h("h1", {}, "Settings"),
    display(),
    apps(),
    files(),
    h("section", { class: "panel" },
      heading("Session", "Signs out of this browser. Tokens keep working."),
      h("div", {}, h("button", { type: "button", onclick: signOut }, "Sign out"))),
  ));
}

function display() {
  const notice = h("div");
  const adult = h("input", { type: "checkbox", class: "switch", role: "switch", checked: state.settings.show_adult });
  const current = state.settings.title_lang;
  // A code set through the API stays selectable even when the list lacks it.
  const langs = current && !LANGS[current] ? { ...LANGS, [current]: current } : LANGS;
  const lang = h("select", {}, options(langs, current, "English"));

  async function save(patch) {
    try {
      state.settings = await api("PATCH", "/settings", patch);
      await loadAll(); // titles and hidden entries depend on these settings
      const saved = message("Saved.");
      notice.replaceChildren(saved);
      setTimeout(() => saved.remove(), 2500);
    } catch (err) {
      adult.checked = state.settings.show_adult;
      lang.value = state.settings.title_lang ?? "";
      notice.replaceChildren(message(err.message, "error"));
    }
  }
  adult.addEventListener("change", () => save({ show_adult: adult.checked }));
  lang.addEventListener("change", () => save({ title_lang: lang.value || null }));

  return h("section", { class: "panel" },
    h("h2", {}, "Display"),
    setting("Adult series", "Show erotica and pornographic series in search and in your list.", adult),
    setting("Title language", "Series show their title in this language when they have one. Otherwise English, then a romanized title.", lang),
    notice,
  );
}

const setting = (name, about, control) => h("label", { class: "setting" },
  h("span", { class: "setting-text" }, h("span", { class: "setting-name" }, name), h("span", { class: "muted small" }, about)),
  control);

const heading = (title, ...about) => h("div", { class: "panel-head" }, h("h2", {}, title), h("p", { class: "muted small" }, ...about));

function copyButton(text) {
  const button = h("button", {
    type: "button",
    async onclick() {
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = "Copied";
      } catch {
        button.textContent = "Copy failed";
      }
      setTimeout(() => (button.textContent = "Copy"), 2000);
    },
  }, "Copy");
  return button;
}

const date = (ms) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });

function apps() {
  const list = h("ul", { class: "tokens" });
  const notice = h("div");
  const created = h("div");
  const name = h("input", { required: true, maxlength: 64, placeholder: "e.g. Phone app" });
  const submit = h("button", { class: "primary" }, "Create token");
  let shown = null; // the token in the box below; revoking it hides the box

  async function refresh() {
    try {
      const tokens = await api("GET", "/tokens");
      list.replaceChildren(...tokens.map((t) => h("li", { class: "row" },
        h("div", { class: "grow" }, t.name,
          h("div", { class: "muted small" }, `Created ${date(t.created_at)} · ${t.last_used_at ? `last used ${date(t.last_used_at)}` : "never used"}`)),
        h("button", { type: "button", class: "danger", onclick: () => revoke(t) }, "Revoke"))));
      if (!tokens.length) list.append(h("li", { class: "muted" }, "No tokens yet."));
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }

  async function revoke(t) {
    if (!confirm(`Revoke “${t.name}”? Apps using it lose access.`)) return;
    try {
      await api("DELETE", `/tokens/${t.id}`);
      if (t.id === shown) created.replaceChildren();
      refresh();
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }

  async function create(ev) {
    ev.preventDefault();
    submit.disabled = true;
    try {
      const t = await api("POST", "/tokens", { name: name.value.trim() });
      shown = t.id;
      name.value = "";
      notice.replaceChildren();
      created.replaceChildren(h("div", { class: "secret" },
        h("p", {}, `Copy the token for “${t.name}” now. It isn't shown again.`),
        h("div", { class: "row" }, h("code", { class: "grow" }, t.token), copyButton(t.token)),
        h("p", { class: "muted small" }, "The app also needs this address:"),
        h("div", { class: "row" }, h("code", { class: "grow" }, location.origin), copyButton(location.origin))));
      refresh();
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    } finally {
      submit.disabled = false;
    }
  }

  refresh();
  return h("section", { class: "panel" },
    heading("Apps", "A token lets an app or a script read and change your list. It can't create, list or revoke tokens. ",
      h("a", { href: "https://github.com/jutsustudio/chapter-tracker#api", target: "_blank", rel: "noopener" }, "How apps use it")),
    list,
    h("form", { class: "token-form", onsubmit: create }, h("label", { class: "grow" }, "New token name", name), submit),
    created,
    notice,
  );
}

/** Splits a file into requests the server accepts, keeping each work with its entries. */
export function chunks(file) {
  const byWork = new Map();
  for (const e of file.entries) {
    if (!byWork.has(e.work_id)) byWork.set(e.work_id, []);
    byWork.get(e.work_id).push(e);
  }
  const out = [];
  let current = null;
  for (const w of file.works) {
    const entries = byWork.get(w.id) ?? [];
    byWork.delete(w.id);
    if (!current || current.works.length >= CHUNK_WORKS || current.entries.length + entries.length > CHUNK_ENTRIES) {
      current = { works: [], entries: [] };
      out.push(current);
    }
    current.works.push(w);
    current.entries.push(...entries);
  }
  // Entries for works that are already in the tracker, not in the file.
  const rest = [...byWork.values()].flat();
  for (let i = 0; i < rest.length; i += CHUNK_ENTRIES) out.push({ works: [], entries: rest.slice(i, i + CHUNK_ENTRIES) });
  return out;
}

function files() {
  const notice = h("div");
  const input = h("input", { type: "file", accept: ".json,application/json", "aria-label": "File to import" });

  async function run() {
    const picked = input.files[0];
    if (!picked) return;
    let file;
    try {
      file = JSON.parse(await picked.text());
    } catch {
      return notice.replaceChildren(message("This file isn't JSON.", "error"));
    }
    if (file?.format !== "chapter-tracker" || file.version !== 1 || !Array.isArray(file.works ?? []) || !Array.isArray(file.entries ?? [])) {
      return notice.replaceChildren(message("This isn't a chapter-tracker export.", "error"));
    }
    const parts = chunks({ works: file.works ?? [], entries: file.entries ?? [] });
    const total = { works_created: 0, works_matched: 0, entries_applied: 0, entries_skipped: 0 };
    input.disabled = true;
    try {
      for (const [i, part] of parts.entries()) {
        notice.replaceChildren(message(`Importing part ${i + 1} of ${parts.length}…`));
        const res = await api("POST", "/import", { format: "chapter-tracker", version: 1, ...part });
        for (const key of Object.keys(total)) total[key] += res[key];
      }
      await loadAll();
      notice.replaceChildren(message(`Imported: ${total.works_created} new series, ${total.works_matched} matched, ${total.entries_applied} entries saved, ${total.entries_skipped} unchanged or older.`));
    } catch (err) {
      notice.replaceChildren(message(`Stopped: ${err.message}. Parts before it were saved; importing the file again is safe.`, "error"));
    } finally {
      input.disabled = false;
      input.value = "";
    }
  }
  input.addEventListener("change", run);

  return h("section", { class: "panel" },
    heading("Export and import", "JSON imports back into any copy; CSV is for spreadsheets."),
    h("div", { class: "row" },
      h("a", { class: "button", href: "/api/export?format=json", download: true }, "Export JSON"),
      h("a", { class: "button", href: "/api/export?format=csv", download: true }, "Export CSV")),
    h("label", {}, "Import a chapter-tracker JSON file", input,
      h("span", { class: "muted small" }, "Series match by MangaBaka or other IDs, and the newer version of each entry wins.")),
    notice,
  );
}
