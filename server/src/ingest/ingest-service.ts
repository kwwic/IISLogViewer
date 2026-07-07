import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IngestProgress } from "@iis/shared";
import { bus } from "../events.js";
import type { WorkerInput, WorkerOut } from "../parser/parse-worker.js";
import { resolveGeoForFile } from "../geoip/geoip-service.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// In dev we run TypeScript via tsx, where worker threads need the tsx ESM
// loader registered *in-thread* — so we launch a small .mjs bootstrap that
// registers tsx then imports the TS worker. In prod we launch the compiled
// `.js` worker directly.
const isTs = __filename.endsWith(".ts");
const workerPath = isTs
  ? path.join(__dirname, "..", "parser", "tsx-worker-bootstrap.mjs")
  : path.join(__dirname, "..", "parser", "parse-worker.js");

const jobs = new Map<string, IngestProgress>();

function update(progress: IngestProgress): void {
  jobs.set(progress.jobId, progress);
  bus.emit("ingest", progress);
}

/**
 * Begin ingesting one or more log files (a single logical import) in a worker
 * thread. Returns a job id immediately; progress is emitted on the `ingest`
 * event bus and readable via getJob().
 */
export function startIngest(filePaths: string[], fileName: string, sourcePath?: string): string {
  const jobId = randomUUID();
  update({
    jobId,
    fileName,
    phase: "queued",
    bytesProcessed: 0,
    bytesTotal: 0,
    linesParsed: 0,
    entriesInserted: 0,
    errorCount: 0,
  });

  const worker = new Worker(workerPath, {
    workerData: { filePaths, fileName, sourcePath } satisfies WorkerInput,
    execArgv: [],
  });

  worker.on("message", (msg: WorkerOut) => {
    const prev = jobs.get(jobId)!;
    if (msg.kind === "progress") {
      update({
        ...prev,
        phase: msg.phase,
        bytesProcessed: msg.bytesProcessed,
        bytesTotal: msg.bytesTotal,
        linesParsed: msg.linesParsed,
        entriesInserted: msg.entriesInserted,
        errorCount: msg.errorCount,
      });
    } else if (msg.kind === "done") {
      update({
        ...prev,
        phase: "done",
        entriesInserted: msg.entryCount,
        errorCount: msg.errorCount,
        bytesProcessed: prev.bytesTotal,
        fileId: msg.fileId,
      });
      // Batch-resolve GeoIP after ingestion (not during) — kicked off async so
      // the job is reported done immediately.
      resolveGeoForFile(msg.fileId).catch((e) =>
        console.error("[geoip] resolution failed:", e),
      );
    } else if (msg.kind === "error") {
      update({ ...prev, phase: "error", error: msg.message });
    }
  });

  worker.on("error", (err) => {
    const prev = jobs.get(jobId);
    if (prev) update({ ...prev, phase: "error", error: err.message });
  });

  worker.on("exit", (code) => {
    const prev = jobs.get(jobId);
    if (prev && prev.phase !== "done" && prev.phase !== "error" && code !== 0) {
      update({ ...prev, phase: "error", error: `worker exited with code ${code}` });
    }
  });

  return jobId;
}

export function getJob(jobId: string): IngestProgress | undefined {
  return jobs.get(jobId);
}

export function listJobs(): IngestProgress[] {
  return [...jobs.values()];
}
