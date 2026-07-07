import type { LogEntry, LogFile, LogQuery, LogQueryResult } from "@iis/shared";
import { config } from "../config.js";
import { getDb, rowToEntry, type EntryRow } from "./database.js";
import { buildFilter, buildOrderBy } from "./query-builder.js";

/** Run the main grid query: filtered, sorted, paginated, with a total count. */
export function queryLogs(q: LogQuery): LogQueryResult {
  const db = getDb();
  const { where, params } = buildFilter(q);
  const orderBy = buildOrderBy(q);

  const limit = Math.min(Math.max(q.limit ?? 100, 1), config.maxPageSize);
  const offset = Math.max(q.offset ?? 0, 0);

  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM entries WHERE ${where}`).get(...params) as {
      c: number;
    }
  ).c;

  const rows = db
    .prepare(
      `SELECT * FROM entries WHERE ${where} ${orderBy} LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as EntryRow[];

  return {
    rows: rows.map(rowToEntry),
    total,
    offset,
    limit,
  };
}

export function getEntry(id: number): LogEntry | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM entries WHERE id = ?").get(id) as EntryRow | undefined;
  return row ? rowToEntry(row) : null;
}

interface FileRow {
  id: number;
  name: string;
  path: string | null;
  size_bytes: number;
  entry_count: number;
  first_ts: number | null;
  last_ts: number | null;
  ingested_at: number;
  geo_resolved: number;
}

export function listFiles(): LogFile[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM log_files ORDER BY ingested_at DESC")
    .all() as FileRow[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    path: r.path,
    sizeBytes: r.size_bytes,
    entryCount: r.entry_count,
    firstTs: r.first_ts,
    lastTs: r.last_ts,
    ingestedAt: r.ingested_at,
    geoResolved: !!r.geo_resolved,
  }));
}

/** Delete a file and all its entries; aggregates are rebuilt by the caller. */
export function deleteFile(fileId: number): void {
  const db = getDb();
  const tx = db.transaction(() => {
    // Keep the FTS external-content index consistent (delete index rows while
    // their content rows still exist, then delete the content).
    db.prepare(
      "DELETE FROM entries_fts WHERE rowid IN (SELECT id FROM entries WHERE file_id = ?)",
    ).run(fileId);
    db.prepare("DELETE FROM entries WHERE file_id = ?").run(fileId);
    db.prepare("DELETE FROM log_files WHERE id = ?").run(fileId);
  });
  tx();
}

/** Wipe all ingested data (entries, files, FTS index, geo cache, aggregates). */
export function clearAllData(): void {
  const db = getDb();
  const tx = db.transaction(() => {
    // External-content FTS5: the special 'delete-all' command clears the index
    // without needing the content rows to still exist.
    db.exec("INSERT INTO entries_fts(entries_fts) VALUES('delete-all')");
    db.exec(`
      DELETE FROM entries;
      DELETE FROM log_files;
      DELETE FROM ip_geo;
      DELETE FROM ip_minute_counts;
      DELETE FROM ip_rate;
    `);
  });
  tx();
  // Reclaim disk space (e.g. after ingesting a large file).
  db.exec("VACUUM");
}
