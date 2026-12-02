<p align="center">
  <a href="https://github.com/jutsustudio/mangaki">Mangaki</a> ·
  <a href="https://github.com/jutsustudio/tanaki">tanaki</a> ·
  <a href="https://github.com/jutsustudio/manga-translate">manga-translate</a> ·
  <a href="https://github.com/jutsustudio/novel-translate">novel-translate</a> ·
  <b>chapter-tracker</b> ·
  <a href="https://mangaki.app/blog/">Blog</a>
</p>

<p align="center">
  <img src="docs/hero.jpg" alt="chapter-tracker: your own reading list for manga, manhwa, manhua and novels" width="100%">
</p>

<p align="center">
  <a href="https://github.com/jutsustudio/chapter-tracker/actions/workflows/ci.yml"><img src="https://github.com/jutsustudio/chapter-tracker/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-141414?logo=cloudflare&logoColor=white" alt="Cloudflare Workers and D1">
  <img src="https://img.shields.io/badge/runtime%20deps-1-141414" alt="One runtime dependency">
  <img src="https://img.shields.io/badge/worker-26%20KiB%20gzipped-141414" alt="Worker: 26 KiB gzipped">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-E0402B" alt="MIT"></a>
</p>

<p align="center">
  <a href="https://mangaki.app/chapter-tracker/">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="#using-it">Using it</a> ·
  <a href="#api">API</a> ·
  <a href="#series-data">Series data</a> ·
  <a href="https://mangaki.app/">Mangaki app</a>
</p>

---

chapter-tracker remembers what you read and where you stopped: status, chapter, volume,
rating, notes and tags for every series. It runs as one Cloudflare Worker with a D1
database in your own Cloudflare account, on the free plan. There is one list and one
owner per copy, and no shared server.

It is a tracker, not a reader. It doesn't host pages or link to reading sites, and it
has no social feed or recommendations.

## Highlights

- **One-click install.** The Deploy button creates the Worker and the database and asks
  for a password. Nothing else to configure.
- **Series search from MangaBaka.** Find a series and add it with its titles, cover and
  links to MangaUpdates, MyAnimeList, AniList and others. Series that MangaBaka lacks
  can be added by hand.
- **A ribbon for the next chapter.** Every series you are reading has a +1 bookmark ribbon
  on its cover. Select several entries to change their status or delete them together.
- **Big lists stay fast.** The whole library loads in one request: 2000 entries in about
  20 ms of database time, filtered and sorted in the browser.
- **Offline-safe sync.** Every write carries a timestamp, so the newer change wins and an
  older one from a device that was offline never overwrites it. Progress only moves
  forward unless you ask otherwise.
- **Your data, in files.** Export to JSON or CSV at any time. The JSON file imports
  back into any copy.
- **Small.** One runtime dependency (Hono) and no build step. Gzipped, the Worker is about
  26 KiB and the web page about 25 KiB. Light and dark themes follow the system.

## Install

### With the Deploy button

<a href="https://deploy.workers.cloudflare.com/?url=https://github.com/jutsustudio/chapter-tracker"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>

1. Press **Deploy to Cloudflare** and sign in to Cloudflare and GitHub.
2. Enter a password for `TRACKER_PASSWORD`. Pick a long one: anyone with it can read
   and change your list, and the sign-in form doesn't limit attempts.
3. Wait for the first build. It deploys the Worker, then creates the tables.
4. Open the `*.workers.dev` address shown in the dashboard and sign in.

Cloudflare copies this repository into your GitHub account and redeploys on every push
to it. To update, sync your copy with this repository on GitHub. New database
migrations run during the deploy.

To use your own domain, open the Worker in the Cloudflare dashboard and add it under
**Settings › Domains & Routes**.

### By hand

Needs Node.js 22.12 or newer and a Cloudflare account.

```bash
git clone https://github.com/jutsustudio/chapter-tracker.git
cd chapter-tracker
npm ci
npx wrangler login
npm run deploy
npx wrangler secret put TRACKER_PASSWORD
```

`npm run deploy` runs `wrangler deploy`, which creates the D1 database on first use, and
then applies the migrations to it.

## Using it

- **Library.** Tabs for each status, search, filters by type, sorting, a grid or a list,
  and the +1 ribbon for the next chapter.
- **Add.** Search MangaBaka, or add a series by hand with its titles and type.
- **Entry.** Status, chapter (with an optional label like `12.5 extra`), volume, rating
  from 0.5 to 10, dates, rereads, priority, tags, a note and where you stopped. You can
  edit the series' titles and cover, or link a hand-added series to MangaBaka later.
- **Settings.** Show or hide adult series, choose which language titles appear in,
  create tokens for apps, export and import.

## API

Everything the web page does goes through a JSON API under `/api`. Apps and scripts sign
in with a token from **Settings › Apps**:

```bash
curl https://tracker.example.workers.dev/api/entries \
  -H "Authorization: Bearer $TRACKER_TOKEN"
```

A token can do everything the web page can, except create, list or revoke tokens.

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/version` | API version. The only route without sign-in. |
| POST, DELETE | `/api/session` | Sign in with `{"password"}` or sign out (web page). |
| GET, POST | `/api/tokens` | List or create tokens (web page only). |
| DELETE | `/api/tokens/:id` | Revoke a token (web page only). |
| GET | `/api/entries` | Every entry, newest change first, and the current `rev`. Filters: `status`, `kind`. |
| GET | `/api/entries/:id` | One entry. |
| PUT | `/api/entries/:id` | Create or replace an entry. The client picks the `id`. |
| PUT | `/api/entries/:id/progress` | Move `chapter` or `volume` forward. `force: true` allows going back. |
| DELETE | `/api/entries/:id` | Delete an entry. Other devices see it in `/api/changes`. |
| GET | `/api/changes?since=` | Entries changed after a `rev`, deletions included. |
| POST | `/api/works` | Add a series of your own. |
| POST | `/api/works/resolve` | Find a series by any external ID, or add it. |
| GET, PATCH | `/api/works/:id` | Read or edit a series: titles, type, cover, IDs. |
| GET | `/api/search?q=` | Search the series already in your tracker by title. |
| GET, PATCH | `/api/settings` | Adult series and title language. |
| GET | `/api/export?format=json` | Everything, as a file that imports back. `format=csv` for spreadsheets. |
| POST | `/api/import` | Merge an export file, up to 1000 series and 1000 entries per request. |

### Writing and syncing

Each write sends `updated_at`, the time of the change in milliseconds. The server keeps
the newer version: a write older than the stored entry comes back with
`"applied": false` and the stored entry, so the client can show it.

To stay in sync, load `/api/entries` once and keep its `rev`. Then ask
`/api/changes?since=<rev>` for what changed, and keep the new `rev` it returns.

Adding a series a reader found somewhere else:

```bash
curl -X POST https://tracker.example.workers.dev/api/works/resolve \
  -H "Authorization: Bearer $TRACKER_TOKEN" -H "content-type: application/json" \
  -d '{"kind":"manhwa","titles":[{"title":"Tidewater Ledger","lang":"en"}],"ext_ids":{"mangaupdates":"123456"}}'

curl -X PUT https://tracker.example.workers.dev/api/entries/$(uuidgen) \
  -H "Authorization: Bearer $TRACKER_TOKEN" -H "content-type: application/json" \
  -d '{"work_id":"<work id from the answer>","status":"reading","chapter":12,"updated_at":'"$(date +%s000)"'}'
```

## Series data

Series search, titles and covers come from [MangaBaka](https://mangabaka.org). Its data
is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).

Your browser searches MangaBaka directly, so the limit of 30 searches a minute applies to
you alone, and the Worker never contacts it. When you add a series, its titles, cover
link and IDs are saved in your copy's database. This repository contains no MangaBaka
data.

## Contributing

Bug reports and pull requests are welcome. chapter-tracker stays small on purpose: one
list per copy, no reader, no social features and nothing that scrapes a website. For
anything larger than a fix, open an issue first.

To run it locally:

```bash
npm ci
cp .dev.vars.example .dev.vars   # then set TRACKER_PASSWORD in it
npm run db:migrate
npm run dev
```

The web page is plain HTML, CSS and JavaScript modules in `public/`, served as static
assets. The Worker in `src/` answers only `/api/*`. Tables are in `migrations/`.

Before you send a pull request, run what CI runs:

```bash
npm run typecheck
npm test                                   # vitest in the Workers runtime, with a local D1
npx wrangler deploy --dry-run --outdir dist
```

## Related

- [Mangaki](https://mangaki.app/): a calm reader for manga, manhwa and webtoons on iPhone and
  iPad ([source](https://github.com/jutsustudio/mangaki)).
- [tanaki](https://github.com/jutsustudio/tanaki): a tiny Komga-compatible server for a folder
  of CBZ files.
- [cbz-tools](https://github.com/jutsustudio/cbz-tools): turns image folders, CBR, PDF and EPUB
  files into a clean CBZ library.
- [manga-translate](https://github.com/jutsustudio/manga-translate): translates manga and manhwa
  pages on your own machine with any OpenAI-compatible API.
- [novel-translate](https://github.com/jutsustudio/novel-translate): translates web novels
  chapter by chapter with any chat model.

## License

MIT. See [LICENSE](LICENSE). Series data from MangaBaka stays under its own license, see
[Series data](#series-data).

The banner is rendered from `docs/hero.html`:

```bash
cd docs && "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
  --hide-scrollbars --force-device-scale-factor=2 --window-size=1200,800 \
  --screenshot="$PWD/hero.png" "file://$PWD/hero.html"
sips -s format jpeg -s formatOptions 86 hero.png --out hero.jpg && rm hero.png
```
