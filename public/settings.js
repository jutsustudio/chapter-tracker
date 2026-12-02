import { api, h, loadAll, message, state } from "./lib.js";

const LANGS = ["en", "ja", "ja-Latn", "ko", "ko-Latn", "zh", "zh-Hans", "zh-Hant", "zh-Latn", "es", "fr", "de", "it", "pt", "pt-BR", "ru", "uk", "pl", "id", "vi", "th", "tr"];
// The server takes up to 1000 works and 1000 entries per request.
const CHUNK_WORKS = 500;
const CHUNK_ENTRIES = 1000;

export function settings(main, _arg, signOut) {
  main.replaceChildren(
    h("h1", {}, "Settings"),
    display(),
    apps(),
    files(),
    h("section", { class: "panel" }, h("h2", {}, "Session"), h("button", { type: "button", onclick: signOut }, "Sign out")),
  );
}

function display() {
  const notice = h("div");
  const adult = h("input", { type: "checkbox", checked: state.settings.show_adult });
  const lang = h("input", { list: "langs", value: state.settings.title_lang ?? "", placeholder: "en", maxlength: 16 });

  async function save(patch) {
    try {
      state.settings = await api("PATCH", "/settings", patch);
      await loadAll(); // titles and hidden entries depend on these settings
      notice.replaceChildren(message("Saved."));
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }
  adult.addEventListener("change", () => save({ show_adult: adult.checked }));
  lang.addEventListener("change", () => save({ title_lang: lang.value.trim() || null }));

  return h("section", { class: "panel" },
    h("h2", {}, "Display"),
    h("label", { class: "check" }, adult, "Show adult series (erotica and pornographic)"),
    h("label", {}, "Title language", lang, h("span", { class: "muted small" }, "Titles in this language come first, then English, then romanized ones.")),
    h("datalist", { id: "langs" }, LANGS.map((l) => h("option", { value: l }))),
    notice,
  );
}

function copyButton(text) {
  return h("button", {
    type: "button",
    async onclick(ev) {
      try {
        await navigator.clipboard.writeText(text);
        ev.target.textContent = "Copied";
      } catch {
        ev.target.textContent = "Copy failed";
      }
    },
  }, "Copy");
}

function apps() {
  const list = h("ul", { class: "tokens" });
  const notice = h("div");
  const created = h("div");
  const name = h("input", { required: true, maxlength: 64, placeholder: "Mangaki on iPhone", "aria-label": "Token name" });

  async function refresh() {
    try {
      const tokens = await api("GET", "/tokens");
      list.replaceChildren(...tokens.map((t) => h("li", { class: "row" },
        h("span", { class: "grow" }, t.name, h("span", { class: "muted small" }, ` · created ${new Date(t.created_at).toLocaleDateString()}`,
          t.last_used_at ? ` · last used ${new Date(t.last_used_at).toLocaleDateString()}` : " · never used")),
        h("button", { type: "button", class: "danger", onclick: () => revoke(t) }, "Revoke"))));
      if (!tokens.length) list.append(h("li", { class: "muted" }, "No apps connected."));
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }

  async function revoke(t) {
    if (!confirm(`Revoke “${t.name}”? Apps using it lose access.`)) return;
    try {
      await api("DELETE", `/tokens/${t.id}`);
      refresh();
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }

  async function create(ev) {
    ev.preventDefault();
    try {
      const { token } = await api("POST", "/tokens", { name: name.value });
      const link = `mangaki://add-tracker?url=${encodeURIComponent(location.origin)}&token=${token}`;
      name.value = "";
      created.replaceChildren(h("div", { class: "secret" },
        h("p", {}, "Copy the token now. It isn't shown again."),
        h("div", { class: "row" }, h("code", { class: "grow" }, token), copyButton(token)),
        h("p", { class: "muted small" }, "Or open this link on the device with Mangaki:"),
        h("div", { class: "row" }, h("code", { class: "grow" }, link), copyButton(link))));
      refresh();
    } catch (err) {
      notice.replaceChildren(message(err.message, "error"));
    }
  }

  refresh();
  return h("section", { class: "panel" },
    h("h2", {}, "Apps"),
    h("p", { class: "muted small" }, "A token lets an app like Mangaki read and update your list. It can't create other tokens."),
    list,
    h("form", { class: "row", onsubmit: create }, name, h("button", { class: "primary" }, "Create token")),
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
    h("h2", {}, "Export and import"),
    h("p", { class: "row" },
      h("a", { class: "button", href: "/api/export?format=json", download: true }, "Export JSON"),
      h("a", { class: "button", href: "/api/export?format=csv", download: true }, "Export CSV")),
    h("label", {}, "Import a chapter-tracker JSON file", input),
    h("p", { class: "muted small" }, "Import merges: series match by MangaBaka or other IDs, and the newer version of each entry wins."),
    notice,
  );
}
