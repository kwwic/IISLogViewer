# IIS Log Viewer

A streaming viewer and analytics tool for **IIS / W3C Extended** web-server logs,
with GeoIP mapping, DDoS / attack-surface detection, live-tail, and PDF/CSV export.

Built as an npm-workspaces monorepo: a Node/Express + SQLite backend and a
React + Vite frontend you open in the browser.

## Features

| Phase | Capability |
|-------|------------|
| **1 — Core** | Streaming W3C parser (worker thread) → SQLite with **FTS5** full-text indexing. Virtualised grid (48k+ rows scroll smoothly) with filtering, search, and column sort. |
| **2 — Analytics & GeoIP** | Overview stats, traffic timeline, top paths/clients/status/UAs. Optional MaxMind **GeoLite2** batch IP resolution → Leaflet map (city heat-dots + click-to-filter country aggregates). |
| **3 — DDoS & Security** | Materialised rolling-60s request-rate per IP (SQL window functions). Spike detection bands on the timeline (mean + 3σ). Attack-surface heuristics: 404 path-probing clusters, scanner user-agent fingerprints, auth brute-force patterns. |
| **4 — Live & Export** | Live-tail via `chokidar`/`fs.watch` streamed over WebSocket. CSV (streamed) and PDF (summary report) export. |
| **Sources** | Browse a local IIS log directory — one subfolder per site, daily-rotated `u_exYYMMDD.log` files — and load any site/date on demand (hourly-rotated files for a date are imported together). |

## Architecture

```
shared/   @iis/shared  — TypeScript types shared by client & server (the API contract)
server/   @iis/server  — Express + better-sqlite3 + ws
  parser/   streaming W3C parser + ingest worker thread
  db/       schema (FTS5 + materialised aggregates), query builder, queries
  analytics/ overview + timeline
  security/  spike detector + DDoS/attack-surface report
  geoip/     MaxMind resolution + map aggregation
  live/      fs.watch tail service
  export/    CSV + PDF
client/   @iis/client  — React + Vite (TanStack Virtual, react-leaflet, recharts, react-query)
```

Key decisions (from the plan):
- **Worker threads** parse + insert off the main event loop so the UI stays responsive on large files. WAL mode lets the worker write while the HTTP server reads.
- The **sliding-window DDoS query** (rolling 60s `COUNT(*)` per IP via SQL window functions) is **materialised** into `ip_rate` after each ingest, so the security report is instant.
- GeoIP lookups are **batched after ingestion**, never during, and cached per distinct IP in `ip_geo`.

## Prerequisites

- **Node.js ≥ 20** (developed on 22). If you use `fnm`/`nvm`, run `fnm use 22`.

## Getting started

```bash
npm install            # installs all workspaces (builds native better-sqlite3)
npm run gen:sample     # writes a realistic demo log to data/logs/sample-iis.log
npm run dev            # starts API (:4000) + Vite client (:5173)
```

Open <http://localhost:5173>, click **Upload log** in the top bar, and pick
`data/logs/sample-iis.log` (or any IIS `.log`). The demo log contains a baseline
of traffic plus a DDoS burst, a 404 path-probing scan, a sqlmap scanner, and an
auth brute-force — so every detector lights up.

> The API port is `SERVER_PORT` (default `4000`), deliberately **not** `PORT`, so
> tooling that injects `PORT` for the client doesn't rebind the API.

## Production build

```bash
npm run build          # builds shared, server (→ dist), and client (→ client/dist)
npm start              # node server/dist/index.js — also serves the built client
```

## Loading from a local IIS directory (Sources)

The **Sources** view loads logs straight from a server-side IIS log folder
without uploading. The expected layout is the standard IIS one — a root folder
containing one subfolder per site, each with daily-rotated files:

```
<root>/
  W3SVC1/                 # one folder per IIS site
    u_ex260613.log        # daily archive  (u_exYYMMDD.log)
    u_ex260614.log
    u_ex260615.log
  W3SVC2/
    u_ex260615.log
```

Set the root with `IIS_LOG_ROOT` (on a real IIS host typically
`C:\inetpub\logs\LogFiles`); otherwise it defaults to `data/iis-sites`. In the
view you can change the path and **Scan**, pick a site, then **Load** a single
date or **Load all dates**. Hourly-rotated files (`u_exYYMMDDHH.log`) for one
date are detected and imported together into a single entry. Already-loaded
site/dates are marked so you don't re-ingest them.

Generate a sample archive to try it:

```bash
npm run gen:sites      # writes data/iis-sites/W3SVC{1,2}/u_exYYMMDD.log
```

A **Loaded data** panel at the bottom of the view lists every ingested dataset
with its row count and size. Remove a single dataset with its **✕** button, or
**Clear all data** to wipe everything (both prompt for confirmation; clear-all
also `VACUUM`s to reclaim disk).

Endpoints: `GET /api/sites`, `GET /api/sites/dates?site=…`, `POST /api/sites/ingest`,
`DELETE /api/files/:id` (one dataset), `DELETE /api/data` (clear all).

## Enabling GeoIP

Geo features are optional and degrade gracefully. To enable them, download
**GeoLite2-City.mmdb** (free, requires a MaxMind account) and place it at:

```
data/geoip/GeoLite2-City.mmdb
```

Then re-ingest a file (or restart the server). IPs resolve in the background and
the GeoIP Map populates.

## Supported log format

IIS **W3C Extended Log Format** — whitespace-delimited with `#Fields:` headers.
The active field order is read from the most recent `#Fields:` directive and may
change mid-file. Unmapped fields are preserved in an `extra` JSON column.

## Useful scripts

| Command | What it does |
|---------|--------------|
| `npm run dev` | API + client with hot reload |
| `npm run gen:sample [lines]` | Generate a demo log (default 50k lines) |
| `npm run gen:sites [days]` | Generate a sample IIS site archive under `data/iis-sites` |
| `npm run build` | Production build of all workspaces |
| `npm run typecheck` | Type-check every workspace |
| `npm start` | Run the compiled server (serves the built client too) |
