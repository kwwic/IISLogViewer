import fs from "node:fs";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import { getDb, rowToEntry, type EntryRow } from "../db/database.js";
import { EntryWriter } from "../db/insert.js";
import { W3CParser } from "../parser/w3c-parser.js";
import { bus } from "../events.js";

// Single active tail session. Watches a file with chokidar (fs.watch under the
// hood) and streams newly-appended W3C lines into the DB, emitting them on the
// `tail` event bus for WebSocket clients.
interface TailState {
  watcher: FSWatcher;
  filePath: string;
  fileId: number;
  position: number;
  leftover: string;
  parser: W3CParser;
  writer: EntryWriter;
  reading: boolean;
}

let state: TailState | null = null;

export function getTailStatus(): { watching: boolean; path: string | null } {
  return { watching: state !== null, path: state?.filePath ?? null };
}

export function startTail(filePath: string): { watching: boolean; path: string } {
  stopTail();
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  const db = getDb();
  const size = fs.statSync(filePath).size;
  const fileId = Number(
    db
      .prepare(`INSERT INTO log_files (name, path, size_bytes, ingested_at) VALUES (?, ?, ?, ?)`)
      .run(`${path.basename(filePath)} (live)`, filePath, 0, Date.now()).lastInsertRowid,
  );

  // Seed the parser with the file header so appended rows map correctly, then
  // tail from the current end of file.
  const parser = new W3CParser();
  seedHeader(filePath, parser);

  const watcher = chokidar.watch(filePath, {
    persistent: true,
    awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
  });

  state = {
    watcher,
    filePath,
    fileId,
    position: size,
    leftover: "",
    parser,
    writer: new EntryWriter(db),
    reading: false,
  };

  watcher.on("change", () => void readNew());
  watcher.on("error", () => bus.emit("tail-status", { watching: false, path: null }));

  bus.emit("tail-status", { watching: true, path: filePath });
  return { watching: true, path: filePath };
}

export function stopTail(): void {
  if (!state) return;
  void state.watcher.close();
  state = null;
  bus.emit("tail-status", { watching: false, path: null });
}

/**
 * Read just the first chunk of the file to prime the field map from its
 * `#Fields:` directive, without loading a potentially huge active log.
 */
function seedHeader(filePath: string, parser: W3CParser): void {
  const HEAD_BYTES = 64 * 1024;
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(HEAD_BYTES);
    const read = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    const lines = buf.toString("utf8", 0, read).split(/\r?\n/);
    for (const line of lines) {
      if (line.startsWith("#")) parser.parseLine(line);
      else if (line.trim().length > 0 && parser.hasFields) break;
    }
  } catch {
    /* best effort */
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

async function readNew(): Promise<void> {
  if (!state || state.reading) return;
  state.reading = true;
  try {
    const size = fs.statSync(state.filePath).size;
    if (size < state.position) {
      // Truncated / rotated — restart from the beginning.
      state.position = 0;
      state.leftover = "";
    }
    if (size === state.position) return;

    const chunk = await readRange(state.filePath, state.position, size);
    state.position = size;

    const text = state.leftover + chunk;
    const lines = text.split(/\r?\n/);
    state.leftover = lines.pop() ?? ""; // last element is a partial line

    const parsed = lines
      .map((line) => state!.parser.parseLine(line))
      .filter((e): e is NonNullable<typeof e> => e !== null);
    if (parsed.length === 0) return;

    const db = getDb();
    const prevMaxId = (
      db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM entries WHERE file_id = ?").get(
        state.fileId,
      ) as { m: number }
    ).m;

    state.writer.insertMany(state.fileId, parsed);

    const newRows = db
      .prepare(`SELECT * FROM entries WHERE file_id = ? AND id > ? ORDER BY id`)
      .all(state.fileId, prevMaxId) as EntryRow[];

    if (newRows.length > 0) {
      db.prepare(
        `UPDATE log_files SET entry_count = (SELECT COUNT(*) FROM entries WHERE file_id = ?),
           last_ts = (SELECT MAX(ts) FROM entries WHERE file_id = ?) WHERE id = ?`,
      ).run(state.fileId, state.fileId, state.fileId);
      bus.emit("tail", newRows.map(rowToEntry));
    }
  } catch (err) {
    console.error("[tail] read error:", err);
  } finally {
    if (state) state.reading = false;
  }
}

function readRange(filePath: string, start: number, end: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = fs.createReadStream(filePath, { start, end: end - 1, encoding: "utf8" });
    stream.on("data", (c) => chunks.push(Buffer.from(c)));
    stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    stream.on("error", reject);
  });
}
