// Ingest worker thread. Streams one or more log files, parses W3C lines,
// batch-inserts into SQLite (its own WAL connection), then rebuilds the
// materialised aggregates once — all off the main event loop so the
// HTTP/WebSocket server stays responsive on large files. Progress is posted
// back via parentPort.
//
// Accepts a *list* of files that together form one logical import (e.g. all
// hourly-rotated files for a single IIS site + date). Each file is parsed with
// a fresh parser since each IIS file carries its own `#Fields:` header.

import fs from "node:fs";
import readline from "node:readline";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { getDb, rebuildAggregates } from "../db/database.js";
import { EntryWriter } from "../db/insert.js";
import { W3CParser, type ParsedEntry } from "./w3c-parser.js";

export interface WorkerInput {
  /** One or more files to ingest into a single log_files row. */
  filePaths: string[];
  /** Display name for the import. */
  fileName: string;
  /** Optional source path/identifier stored on the log_files row. */
  sourcePath?: string;
}

export type WorkerOut =
  | {
      kind: "progress";
      phase: "parsing" | "indexing";
      bytesProcessed: number;
      bytesTotal: number;
      linesParsed: number;
      entriesInserted: number;
      errorCount: number;
    }
  | {
      kind: "done";
      fileId: number;
      entryCount: number;
      firstTs: number | null;
      lastTs: number | null;
      errorCount: number;
    }
  | { kind: "error"; message: string };

const BATCH_SIZE = 2000;
const PROGRESS_INTERVAL_MS = 150;

function post(msg: WorkerOut): void {
  parentPort?.postMessage(msg);
}

async function run(): Promise<void> {
  const input = workerData as WorkerInput;
  const filePaths = input.filePaths.filter((p) => fs.existsSync(p));
  if (filePaths.length === 0) throw new Error("No existing files to ingest.");
  const fileName = input.fileName || path.basename(filePaths[0]);
  const bytesTotal = filePaths.reduce((sum, p) => sum + fs.statSync(p).size, 0);

  const db = getDb();
  const writer = new EntryWriter(db);

  const fileId = Number(
    db
      .prepare(
        `INSERT INTO log_files (name, path, size_bytes, ingested_at) VALUES (?, ?, ?, ?)`,
      )
      .run(fileName, input.sourcePath ?? filePaths[0], bytesTotal, Date.now()).lastInsertRowid,
  );

  let batch: ParsedEntry[] = [];
  let bytesProcessed = 0;
  let linesParsed = 0;
  let entriesInserted = 0;
  let errorCount = 0;
  let firstTs: number | null = null;
  let lastTs: number | null = null;
  let lastProgress = 0;

  const flush = () => {
    if (batch.length === 0) return;
    const res = writer.insertMany(fileId, batch);
    entriesInserted += res.inserted;
    if (res.minTs !== null) firstTs = firstTs === null ? res.minTs : Math.min(firstTs, res.minTs);
    if (res.maxTs !== null) lastTs = lastTs === null ? res.maxTs : Math.max(lastTs, res.maxTs);
    batch = [];
  };

  const maybeProgress = () => {
    const now = Date.now();
    if (now - lastProgress < PROGRESS_INTERVAL_MS) return;
    lastProgress = now;
    post({
      kind: "progress",
      phase: "parsing",
      bytesProcessed,
      bytesTotal,
      linesParsed,
      entriesInserted,
      errorCount,
    });
  };

  // Each daily/hourly file is self-contained with its own header.
  for (const filePath of filePaths) {
    const parser = new W3CParser();
    const rl = readline.createInterface({
      input: fs.createReadStream(filePath, { encoding: "utf8" }),
      crlfDelay: Number.POSITIVE_INFINITY,
    });
    for await (const line of rl) {
      bytesProcessed += Buffer.byteLength(line, "utf8") + 1;
      linesParsed++;
      const entry = parser.parseLine(line);
      if (entry) {
        batch.push(entry);
        if (batch.length >= BATCH_SIZE) flush();
      }
      maybeProgress();
    }
    flush();
    errorCount += parser.errorCount;
  }

  // Finalise the file row.
  db.prepare(
    `UPDATE log_files SET entry_count = ?, first_ts = ?, last_ts = ? WHERE id = ?`,
  ).run(entriesInserted, firstTs, lastTs, fileId);

  // Materialise aggregates once (the heavy rolling-window precompute).
  post({
    kind: "progress",
    phase: "indexing",
    bytesProcessed: bytesTotal,
    bytesTotal,
    linesParsed,
    entriesInserted,
    errorCount,
  });
  rebuildAggregates();

  post({ kind: "done", fileId, entryCount: entriesInserted, firstTs, lastTs, errorCount });
}

run().catch((err: unknown) => {
  post({ kind: "error", message: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
