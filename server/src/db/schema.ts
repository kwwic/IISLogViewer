// SQLite schema. Applied idempotently on startup.
//
// Design notes:
//  - `entries` is the fact table; one row per log line.
//  - `entries_fts` is an FTS5 external-content index over the text columns,
//    populated manually during ingest (in the same transaction) for speed.
//  - `ip_geo` caches MaxMind lookups so we resolve each distinct IP once.
//  - `ip_minute_counts` and `ip_rate` are *materialised aggregates* rebuilt
//    after ingestion. `ip_rate` holds the precomputed rolling-60s peak per IP
//    (the DDoS sliding-window query) so the security report reads instantly.

export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = /* sql */ `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS log_files (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL,
  path         TEXT,
  size_bytes   INTEGER NOT NULL DEFAULT 0,
  entry_count  INTEGER NOT NULL DEFAULT 0,
  first_ts     INTEGER,
  last_ts      INTEGER,
  ingested_at  INTEGER NOT NULL,
  geo_resolved INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS entries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id      INTEGER NOT NULL REFERENCES log_files(id) ON DELETE CASCADE,
  ts           INTEGER NOT NULL,
  server_ip    TEXT,
  method       TEXT,
  uri_stem     TEXT,
  uri_query    TEXT,
  port         INTEGER,
  username     TEXT,
  client_ip    TEXT,
  user_agent   TEXT,
  referer      TEXT,
  host         TEXT,
  status       INTEGER,
  sub_status   INTEGER,
  win32_status INTEGER,
  sc_bytes     INTEGER,
  cs_bytes     INTEGER,
  time_taken   INTEGER,
  extra        TEXT
);

CREATE INDEX IF NOT EXISTS idx_entries_ts        ON entries(ts);
CREATE INDEX IF NOT EXISTS idx_entries_client_ip ON entries(client_ip);
CREATE INDEX IF NOT EXISTS idx_entries_status    ON entries(status);
CREATE INDEX IF NOT EXISTS idx_entries_file      ON entries(file_id);
CREATE INDEX IF NOT EXISTS idx_entries_uri       ON entries(uri_stem);
-- Composite index powering the per-IP, time-ordered sliding-window scan.
CREATE INDEX IF NOT EXISTS idx_entries_ip_ts     ON entries(client_ip, ts);

-- Full-text index over the searchable text columns (external content).
CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
  uri_stem, uri_query, user_agent, referer,
  content='entries',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

-- Per-distinct-IP geo cache.
CREATE TABLE IF NOT EXISTS ip_geo (
  ip           TEXT PRIMARY KEY,
  country      TEXT,
  country_name TEXT,
  city         TEXT,
  lat          REAL,
  lon          REAL,
  resolved_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ip_geo_country ON ip_geo(country);

-- Materialised aggregate: requests per IP per minute.
CREATE TABLE IF NOT EXISTS ip_minute_counts (
  client_ip TEXT    NOT NULL,
  minute    INTEGER NOT NULL,
  cnt       INTEGER NOT NULL,
  PRIMARY KEY (client_ip, minute)
);

-- Materialised result of the rolling-60s sliding-window query, per IP.
CREATE TABLE IF NOT EXISTS ip_rate (
  client_ip         TEXT PRIMARY KEY,
  peak60            INTEGER NOT NULL,
  peak_window_start INTEGER NOT NULL,
  total             INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ip_rate_peak ON ip_rate(peak60 DESC);
`;
