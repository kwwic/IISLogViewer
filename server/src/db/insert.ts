import type Database from "better-sqlite3";
import type { ParsedEntry } from "../parser/w3c-parser.js";

/**
 * Prepared-statement writer for log entries. Inserts into `entries` and the
 * `entries_fts` external-content index within a single transaction. Shared by
 * the ingest worker and the live-tail watcher.
 */
export class EntryWriter {
  private insertEntry: Database.Statement;
  private insertFts: Database.Statement;
  private txInsertMany: Database.Transaction;

  constructor(db: Database.Database) {
    this.insertEntry = db.prepare(/* sql */ `
      INSERT INTO entries (
        file_id, ts, server_ip, method, uri_stem, uri_query, port, username,
        client_ip, user_agent, referer, host, status, sub_status,
        win32_status, sc_bytes, cs_bytes, time_taken, extra
      ) VALUES (
        @file_id, @ts, @server_ip, @method, @uri_stem, @uri_query, @port, @username,
        @client_ip, @user_agent, @referer, @host, @status, @sub_status,
        @win32_status, @sc_bytes, @cs_bytes, @time_taken, @extra
      )
    `);
    this.insertFts = db.prepare(/* sql */ `
      INSERT INTO entries_fts (rowid, uri_stem, uri_query, user_agent, referer)
      VALUES (?, ?, ?, ?, ?)
    `);

    this.txInsertMany = db.transaction((fileId: number, entries: ParsedEntry[]) => {
      let minTs = Number.POSITIVE_INFINITY;
      let maxTs = Number.NEGATIVE_INFINITY;
      for (const e of entries) {
        const info = this.insertEntry.run({
          file_id: fileId,
          ts: e.ts,
          server_ip: e.server_ip,
          method: e.method,
          uri_stem: e.uri_stem,
          uri_query: e.uri_query,
          port: e.port,
          username: e.username,
          client_ip: e.client_ip,
          user_agent: e.user_agent,
          referer: e.referer,
          host: e.host,
          status: e.status,
          sub_status: e.sub_status,
          win32_status: e.win32_status,
          sc_bytes: e.sc_bytes,
          cs_bytes: e.cs_bytes,
          time_taken: e.time_taken,
          extra: e.extra ? JSON.stringify(e.extra) : null,
        });
        this.insertFts.run(
          info.lastInsertRowid as number,
          e.uri_stem,
          e.uri_query,
          e.user_agent,
          e.referer,
        );
        if (e.ts < minTs) minTs = e.ts;
        if (e.ts > maxTs) maxTs = e.ts;
      }
      return {
        inserted: entries.length,
        minTs: Number.isFinite(minTs) ? minTs : null,
        maxTs: Number.isFinite(maxTs) ? maxTs : null,
      };
    });
  }

  /** Insert a batch of entries for a file in one transaction. */
  insertMany(fileId: number, entries: ParsedEntry[]): {
    inserted: number;
    minTs: number | null;
    maxTs: number | null;
  } {
    if (entries.length === 0) return { inserted: 0, minTs: null, maxTs: null };
    return this.txInsertMany(fileId, entries) as {
      inserted: number;
      minTs: number | null;
      maxTs: number | null;
    };
  }
}
