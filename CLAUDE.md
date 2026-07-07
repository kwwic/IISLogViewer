# CLAUDE.md — working notes for this repo

IIS / W3C log viewer. npm-workspaces monorepo: `shared` (types) · `server`
(Express + better-sqlite3 + ws) · `client` (React + Vite).

## Run / build

- Node 22 via `fnm` (binaries at `~/.local/share/fnm/node-versions/v22.22.3/installation/bin`). `fnm` is in `.zshrc`; non-login shells must add that dir to `PATH`.
- `npm run dev` — builds `shared`, then runs API (`:4000`, tsx watch) + client (`:5173`, Vite) via `concurrently`. Vite proxies `/api` and `/ws` → `:4000`.
- `npm run build` — `shared` → `server/dist` → `client/dist`. `npm start` runs the compiled server and also serves `client/dist`.
- `npm run gen:sample [lines]` — writes a demo log to `data/logs/sample-iis.log` containing seeded attacks (DDoS burst, 404 probing, sqlmap UA, auth brute-force).
- `npm run gen:sites [days]` — writes a sample IIS archive to `data/iis-sites/W3SVC{1,2}/u_exYYMMDD.log` (the Sources view's expected layout).
- Runtime data lives under `data/` (gitignored): `iis.db` (+ WAL), `logs/`, `geoip/`, `iis-sites/`, `exports/`.

## Non-obvious gotchas (don't relearn these)

- **API port is `SERVER_PORT`, not `PORT`.** Preview/dev tooling injects `PORT`
  for the client; if the server read `PORT` it would rebind onto the client's
  port and break the proxy. See `server/src/config.ts`.
- **tsx + worker threads:** tsx's loader injected via `--import` does NOT apply
  to a worker thread's nested module resolution. The ingest worker is launched
  in dev through `server/src/parser/tsx-worker-bootstrap.mjs`, which calls
  `register()` from `tsx/esm/api` *in-thread* before importing the `.ts` worker.
  In prod the compiled `parse-worker.js` is launched directly. The switch is in
  `server/src/ingest/ingest-service.ts` (keyed on whether `import.meta.url` ends
  with `.ts`).
- **better-sqlite3 binds JS numbers as REAL.** `ts / ?` with a bound `60000`
  becomes float division and breaks time-bucketing. Use modulo (`ts - (ts % ms)`)
  or interpolate trusted integer constants into the SQL (never user input).

## Data model

- `entries` (fact table) + `entries_fts` (FTS5 external-content, populated in the
  same insert transaction). `ip_geo` caches MaxMind lookups per distinct IP.
- Materialised aggregates rebuilt after each ingest in `rebuildAggregates()`:
  `ip_minute_counts` and `ip_rate` (the precomputed rolling-60s peak per IP — the
  DDoS sliding-window query).
- The shared filter→SQL logic is `server/src/db/query-builder.ts`; every view
  (grid, analytics, geo, security exports) goes through `buildFilter()` so they
  all honour the same filters, including FTS search and country joins.

## Local IIS archive (Sources)

`server/src/iis/archive-service.ts` scans a root dir of per-site subfolders for
daily `u_exYYMMDD.log` (or hourly `u_exYYMMDDHH.log`) files. Root defaults to
`config.defaultLogRoot` (`IIS_LOG_ROOT` env, else `data/iis-sites`). The ingest
worker (`parse-worker.ts`) takes a **list** of files (`WorkerInput.filePaths`)
so a date's hourly files import into one `log_files` row, rebuilding aggregates
once; `startIngest(filePaths, name, sourcePath)` is the single entry point used
by upload, path-ingest, and `/api/sites/ingest`. "Loaded" state is detected by
matching `log_files.name` against `importName(site, date)` = `"<site> · <date>"`.

## GeoIP

Optional. Drop `GeoLite2-City.mmdb` in `data/geoip/`; resolution runs in the
background after ingest. Absent DB → `available:false` and a setup-instructions UI.
