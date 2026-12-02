import { add } from "./add.js";
import { entry } from "./entry.js";
import { api, h, loadAll, message, setTitle } from "./lib.js";
import { library } from "./library.js";
import { settings } from "./settings.js";

const main = document.getElementById("main");
const views = { "": library, add, entry, settings };
const titles = { "": "Library", add: "Add a series", settings: "Settings" }; // an entry names itself once loaded
let signedIn = false;

function route() {
  if (!signedIn) return;
  const [, name = "", arg = ""] = location.hash.match(/^#\/([^/]*)\/?(.*)$/) ?? [];
  const view = views[name] ?? library;
  setTitle(name === "entry" ? null : titles[name] ?? titles[""]);
  document.querySelectorAll("nav a").forEach((a) => a.setAttribute("aria-current", String(a.getAttribute("href") === `#/${name}`)));
  view(main, decodeURIComponent(arg), signOut);
  window.scrollTo(0, 0);
}

function login(note) {
  signedIn = false;
  document.body.classList.add("signed-out");
  setTitle("Sign in");
  const password = h("input", { type: "password", required: true, autocomplete: "current-password", "aria-label": "Password" });
  const notice = h("div", {}, note ?? "");
  async function submit(ev) {
    ev.preventDefault();
    try {
      await api("POST", "/session", { password: password.value });
      await start();
    } catch (err) {
      notice.replaceChildren(message(err.status === 503
        ? "This tracker has no password yet. Set the TRACKER_PASSWORD secret on the Worker, as the README shows."
        : err.status === 401 ? "Wrong password." : err.message, "error"));
    }
  }
  main.replaceChildren(h("form", { class: "login panel", onsubmit: submit },
    h("h1", {}, "Sign in"),
    h("label", {}, "Password", password),
    h("button", { class: "primary" }, "Sign in"),
    notice));
  password.focus();
}

async function start() {
  main.replaceChildren(message("Loading…"));
  try {
    await loadAll();
  } catch (err) {
    if (err.status === 401 || err.status === 503) return login();
    return main.replaceChildren(message(err.message, "error"));
  }
  signedIn = true;
  document.body.classList.remove("signed-out");
  route();
}

async function signOut() {
  await api("DELETE", "/session").catch(() => {});
  login(message("Signed out."));
}

window.addEventListener("hashchange", route);
window.addEventListener("signedout", () => signedIn && login(message("Your session ended. Sign in again.")));
start();
