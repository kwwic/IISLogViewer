import { Router, type Request } from "express";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { LogQuery, SortableColumn, SortDir, TimelineInterval } from "@iis/shared";
import { config } from "../config.js";
import { rebuildAggregates } from "../db/database.js";
import { clearAllData, deleteFile, listFiles, queryLogs } from "../db/queries.js";
import { getJob, listJobs, startIngest } from "../ingest/ingest-service.js";
import { getOverview, getTimeline } from "../analytics/analytics-service.js";
import { getGeoResult, resolveAllFiles } from "../geoip/geoip-service.js";
import { getSecurityReport } from "../security/ddos-service.js";
import { exportCsv, exportPdf } from "../export/export-service.js";
import { getTailStatus, startTail, stopTail } from "../live/tail-service.js";
import {
  importName,
  listDates,
  listSites,
  resolveFilesForDate,
} from "../iis/archive-service.js";

export const api = Router();

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
function num(v: unknown): number | undefined {
  if (typeof v !== "string" || v.length === 0) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
/** Accept either epoch-ms or an ISO date string for time bounds. */
function ts(v: unknown): number | undefined {
  if (typeof v !== "string" || v.length === 0) return undefined;
  if (/^\d+$/.test(v)) return Number(v);
  const parsed = Date.parse(v);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function parseLogQuery(req: Request): LogQuery {
  const q = req.query;
  return {
    search: str(q.search),
    clientIp: str(q.clientIp),
    method: str(q.method),
    status: str(q.status),
    uriContains: str(q.uriContains),
    from: ts(q.from),
    to: ts(q.to),
    country: str(q.country),
    fileId: num(q.fileId),
    sort: str(q.sort) as SortableColumn | undefined,
    dir: str(q.dir) as SortDir | undefined,
    offset: num(q.offset),
    limit: num(q.limit),
  };
}

api.get("/health", (_req, res) => {
  res.json({ ok: true, version: "0.1.0" });
});

// ---- Files & ingestion ----

api.get("/files", (_req, res) => {
  res.json(listFiles());
});

api.delete("/files/:id", (req, res) => {
  deleteFile(Number(req.params.id));
  rebuildAggregates();
  res.json({ ok: true });
});

// Clear ALL ingested data.
api.delete("/data", (_req, res) => {
  stopTail(); // a live tail writes into a log_files row we're about to drop
  clearAllData();
  res.json({ ok: true });
});

api.post("/ingest", (req, res) => {
  const filePath = str(req.body?.path);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(400).json({ error: "Provide an existing file `path`." });
    return;
  }
  const jobId = startIngest([filePath], path.basename(filePath));
  res.json({ jobId });
});

// Raw-body upload: client streams the file as the request body.
api.post("/upload", (req, res) => {
  const name = str(req.query.name) ?? `upload-${randomUUID()}.log`;
  const safeName = path.basename(name);
  const dest = path.join(config.logsDir, `${Date.now()}-${safeName}`);
  const out = fs.createWriteStream(dest);
  req.pipe(out);
  out.on("finish", () => {
    const jobId = startIngest([dest], safeName);
    res.json({ jobId });
  });
  out.on("error", (err) => res.status(500).json({ error: err.message }));
});

// ---- Local IIS archive directory ----

// List site folders under a root (defaults to config.defaultLogRoot).
api.get("/sites", (req, res) => {
  res.json(listSites(str(req.query.root)));
});

// List available archive dates for a site.
api.get("/sites/dates", (req, res) => {
  const site = str(req.query.site);
  if (!site) {
    res.status(400).json({ error: "Provide a `site`." });
    return;
  }
  res.json(listDates(str(req.query.root), site));
});

// Ingest a site on demand: one date if `date` given, else all dates.
api.post("/sites/ingest", (req, res) => {
  const site = str(req.body?.site);
  const root = str(req.body?.root);
  const date = str(req.body?.date);
  if (!site) {
    res.status(400).json({ error: "Provide a `site`." });
    return;
  }
  const { files, siteDir } = resolveFilesForDate(root, site, date);
  if (files.length === 0) {
    res.status(404).json({ error: "No log files found for that site/date." });
    return;
  }
  const jobId = startIngest(files, importName(path.basename(site), date), siteDir);
  res.json({ jobId, fileCount: files.length });
});

api.get("/jobs", (_req, res) => res.json(listJobs()));
api.get("/jobs/:id", (req, res) => {
  const job = getJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: "job not found" });
    return;
  }
  res.json(job);
});

// ---- Querying & analytics ----

api.get("/logs", (req, res) => {
  res.json(queryLogs(parseLogQuery(req)));
});

api.get("/overview", (req, res) => {
  res.json(getOverview(parseLogQuery(req)));
});

api.get("/timeline", (req, res) => {
  const interval = str(req.query.interval) as TimelineInterval | undefined;
  res.json(getTimeline(parseLogQuery(req), interval));
});

api.get("/geo", async (req, res) => {
  res.json(await getGeoResult(parseLogQuery(req)));
});

// Resolve GeoIP for all already-ingested files (e.g. after adding the DB).
api.post("/geo/resolve", async (_req, res) => {
  res.json(await resolveAllFiles());
});

api.get("/security", (_req, res) => {
  res.json(getSecurityReport());
});

// ---- Live tail ----

api.post("/tail/start", (req, res) => {
  const filePath = str(req.body?.path);
  if (!filePath) {
    res.status(400).json({ error: "Provide a file `path` to tail." });
    return;
  }
  try {
    res.json(startTail(filePath));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

api.post("/tail/stop", (_req, res) => {
  stopTail();
  res.json({ ok: true });
});

api.get("/tail/status", (_req, res) => res.json(getTailStatus()));

// ---- Export ----

api.get("/export", (req, res) => {
  const format = str(req.query.format) ?? "csv";
  const query = parseLogQuery(req);
  if (format === "pdf") exportPdf(query, res);
  else exportCsv(query, res);
});
