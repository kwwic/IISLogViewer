import type {
  LogQuery,
  OverviewStats,
  TimelineInterval,
  TimelineResult,
  TopItem,
} from "@iis/shared";
import { getDb } from "../db/database.js";
import { buildFilter } from "../db/query-builder.js";
import { detectSpikes } from "../security/spike-detector.js";

const INTERVAL_MS: Record<TimelineInterval, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
};

function topBy(column: string, where: string, params: unknown[], limit = 10): TopItem[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT CAST(${column} AS TEXT) AS key, COUNT(*) AS count
       FROM entries
       WHERE ${where} AND ${column} IS NOT NULL
       GROUP BY ${column}
       ORDER BY count DESC
       LIMIT ?`,
    )
    .all(...params, limit) as TopItem[];
}

export function getOverview(q: LogQuery): OverviewStats {
  const db = getDb();
  const { where, params } = buildFilter(q);

  const agg = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COUNT(DISTINCT client_ip) AS uniqueClients,
         AVG(time_taken) AS avgTimeTaken,
         COALESCE(SUM(sc_bytes), 0) AS totalBytes,
         SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors,
         MIN(ts) AS firstTs,
         MAX(ts) AS lastTs
       FROM entries WHERE ${where}`,
    )
    .get(...params) as {
    total: number;
    uniqueClients: number;
    avgTimeTaken: number | null;
    totalBytes: number;
    errors: number;
    firstTs: number | null;
    lastTs: number | null;
  };

  return {
    totalRequests: agg.total,
    uniqueClients: agg.uniqueClients,
    errorRate: agg.total > 0 ? agg.errors / agg.total : 0,
    avgTimeTaken: agg.avgTimeTaken ?? 0,
    totalBytes: agg.totalBytes,
    firstTs: agg.firstTs,
    lastTs: agg.lastTs,
    topPaths: topBy("uri_stem", where, params),
    topClients: topBy("client_ip", where, params),
    topStatus: topBy("status", where, params),
    topUserAgents: topBy("user_agent", where, params),
  };
}

/** Pick a sensible bucket size from the time span when not specified. */
function autoInterval(spanMs: number): TimelineInterval {
  if (spanMs <= 3 * 3_600_000) return "minute";
  if (spanMs <= 7 * 86_400_000) return "hour";
  return "day";
}

export function getTimeline(q: LogQuery, interval?: TimelineInterval): TimelineResult {
  const db = getDb();
  const { where, params } = buildFilter(q);

  const span = db
    .prepare(`SELECT MIN(ts) AS lo, MAX(ts) AS hi FROM entries WHERE ${where}`)
    .get(...params) as { lo: number | null; hi: number | null };

  const chosen =
    interval && interval in INTERVAL_MS
      ? interval
      : autoInterval((span.hi ?? 0) - (span.lo ?? 0));
  // `ms` is a trusted constant from INTERVAL_MS (never user input). Interpolate
  // it as an integer literal: better-sqlite3 binds JS numbers as REAL, which
  // would turn `ts / ?` into float division and defeat the bucketing.
  const ms = INTERVAL_MS[chosen];

  const buckets = db
    .prepare(
      `SELECT ts - (ts % ${ms}) AS ts,
              COUNT(*) AS requests,
              SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors,
              COALESCE(AVG(time_taken), 0) AS avgTimeTaken,
              COALESCE(SUM(sc_bytes), 0) AS bytesSent
       FROM entries WHERE ${where}
       GROUP BY ts - (ts % ${ms})
       ORDER BY 1`,
    )
    .all(...params) as TimelineResult["buckets"];

  return { interval: chosen, buckets, spikes: detectSpikes(q) };
}
