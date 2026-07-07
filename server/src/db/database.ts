import Database from "better-sqlite3";
import type { LogEntry } from "@iis/shared";
import { config, ensureDataDirs } from "../config.js";
import { SCHEMA_SQL, SCHEMA_VERSION } from "./schema.js";

let db: Database.Database | null = null;

/** Open (once) and configure the SQLite database. */
export function getDb(): Database.Database {
  if (db) return db;
  ensureDataDirs();
  db = new Database(config.dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("temp_store = MEMORY");
  db.pragma("cache_size = -64000"); // ~64MB page cache
  db.pragma("mmap_size = 268435456"); // 256MB
  db.exec(SCHEMA_SQL);
  db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)").run(
    String(SCHEMA_VERSION),
  );
  return db;
}

/** Shape of a row from the `entries` table (snake_case columns). */
export interface EntryRow {
  id: number;
  file_id: number;
  ts: number;
  server_ip: string | null;
  method: string | null;
  uri_stem: string | null;
  uri_query: string | null;
  port: number | null;
  username: string | null;
  client_ip: string | null;
  user_agent: string | null;
  referer: string | null;
  host: string | null;
  status: number | null;
  sub_status: number | null;
  win32_status: number | null;
  sc_bytes: number | null;
  cs_bytes: number | null;
  time_taken: number | null;
  extra: string | null;
}

export function rowToEntry(r: EntryRow): LogEntry {
  return {
    id: r.id,
    fileId: r.file_id,
    ts: r.ts,
    serverIp: r.server_ip,
    method: r.method,
    uriStem: r.uri_stem,
    uriQuery: r.uri_query,
    port: r.port,
    username: r.username,
    clientIp: r.client_ip,
    userAgent: r.user_agent,
    referer: r.referer,
    host: r.host,
    status: r.status,
    subStatus: r.sub_status,
    win32Status: r.win32_status,
    scBytes: r.sc_bytes,
    csBytes: r.cs_bytes,
    timeTaken: r.time_taken,
    extra: r.extra ? (JSON.parse(r.extra) as Record<string, string>) : null,
  };
}

/**
 * Rebuild the materialised aggregates after ingestion.
 *
 *  - `ip_minute_counts`: requests per IP per minute.
 *  - `ip_rate`: the precomputed rolling-60s sliding-window peak per IP, the
 *    expensive DDoS query, materialised so the security report is instant.
 *
 * Scoped to a single file when `fileId` is given (re-aggregating just that
 * file's IPs would still need a global recompute for correctness, so we
 * recompute globally — fast enough thanks to the indexes).
 */
export function rebuildAggregates(): void {
  const d = getDb();
  const tx = d.transaction(() => {
    d.exec("DELETE FROM ip_minute_counts; DELETE FROM ip_rate;");

    d.exec(/* sql */ `
      INSERT INTO ip_minute_counts (client_ip, minute, cnt)
      SELECT client_ip, (ts / 60000) * 60000 AS minute, COUNT(*)
      FROM entries
      WHERE client_ip IS NOT NULL
      GROUP BY client_ip, minute;
    `);

    // Exact rolling 60-second window count per IP via SQL window functions,
    // then pick each IP's peak window. This is the "sliding-window DDoS query"
    // the plan calls for — materialised here once per ingest.
    d.exec(/* sql */ `
      INSERT INTO ip_rate (client_ip, peak60, peak_window_start, total)
      WITH rolling AS (
        SELECT
          client_ip,
          ts,
          COUNT(*) OVER (
            PARTITION BY client_ip
            ORDER BY ts
            RANGE BETWEEN 60000 PRECEDING AND CURRENT ROW
          ) AS r
        FROM entries
        WHERE client_ip IS NOT NULL
      ),
      ranked AS (
        SELECT
          client_ip, ts, r,
          ROW_NUMBER() OVER (PARTITION BY client_ip ORDER BY r DESC, ts ASC) AS rn
        FROM rolling
      ),
      totals AS (
        SELECT client_ip, COUNT(*) AS total
        FROM entries
        WHERE client_ip IS NOT NULL
        GROUP BY client_ip
      )
      SELECT k.client_ip, k.r, k.ts - 60000, t.total
      FROM ranked k
      JOIN totals t ON t.client_ip = k.client_ip
      WHERE k.rn = 1;
    `);
  });
  tx();
}

export function closeDb(): void {
  db?.close();
  db = null;
}
