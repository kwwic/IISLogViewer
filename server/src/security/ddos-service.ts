import type {
  AttackFinding,
  RateOffender,
  SecurityReport,
  Severity,
} from "@iis/shared";
import { config } from "../config.js";
import { getDb } from "../db/database.js";

// Substrings that strongly indicate an automated scanner / hostile client.
const SCANNER_SIGNATURES = [
  "sqlmap",
  "nikto",
  "nmap",
  "masscan",
  "zgrab",
  "acunetix",
  "nessus",
  "openvas",
  "dirbuster",
  "gobuster",
  "wpscan",
  "fuzz",
  "nuclei",
  "censys",
];
// The most aggressive of the above — bumps severity to "high".
const AGGRESSIVE = new Set(["sqlmap", "nikto", "nessus", "acunetix", "openvas", "nuclei"]);

// URI fragments that look like authentication / admin endpoints.
const AUTH_PATTERNS = [
  "%login%",
  "%signin%",
  "%/admin%",
  "%auth%",
  "%wp-login%",
  "%xmlrpc%",
  "%/.git%",
];

/**
 * Build the full security report from ingested data: rate offenders (from the
 * materialised rolling-window table) plus attack-surface findings.
 */
export function getSecurityReport(): SecurityReport {
  const rateThreshold = config.rateThresholdPer60s;
  return {
    rateThreshold,
    offenders: getRateOffenders(rateThreshold),
    findings: [
      ...detectRateSpikeFindings(rateThreshold),
      ...detectPathProbing(),
      ...detectScannerUserAgents(),
      ...detectAuthBruteForce(),
    ].sort((a, b) => severityRank(b.severity) - severityRank(a.severity)),
  };
}

function getRateOffenders(threshold: number): RateOffender[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT r.client_ip AS clientIp, r.peak60 AS peakRps60, r.total AS totalRequests,
              r.peak_window_start AS peakWindowStart,
              (SELECT country FROM ip_geo WHERE ip = r.client_ip) AS country
       FROM ip_rate r
       WHERE r.peak60 >= ?
       ORDER BY r.peak60 DESC
       LIMIT 100`,
    )
    .all(threshold) as RateOffender[];
}

function detectRateSpikeFindings(threshold: number): AttackFinding[] {
  const offenders = getRateOffenders(threshold).slice(0, 25);
  return offenders.map((o) => {
    const severity: Severity =
      o.peakRps60 >= threshold * 5 ? "critical" : o.peakRps60 >= threshold * 2 ? "high" : "medium";
    return {
      type: "rate-spike",
      severity,
      clientIp: o.clientIp,
      title: `High request rate from ${o.clientIp}`,
      detail: `Peak of ${o.peakRps60} requests in a 60s window (threshold ${threshold}); ${o.totalRequests} requests total.`,
      count: o.peakRps60,
      firstTs: o.peakWindowStart,
      lastTs: o.peakWindowStart + 60_000,
      samples: [],
      country: o.country ?? null,
    };
  });
}

function detectPathProbing(): AttackFinding[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT client_ip AS clientIp,
              COUNT(DISTINCT uri_stem) AS distinct404,
              COUNT(*) AS total404,
              MIN(ts) AS firstTs, MAX(ts) AS lastTs,
              (SELECT country FROM ip_geo WHERE ip = entries.client_ip) AS country
       FROM entries
       WHERE status = 404 AND client_ip IS NOT NULL
       GROUP BY client_ip
       HAVING distinct404 >= 15
       ORDER BY distinct404 DESC
       LIMIT 50`,
    )
    .all() as {
    clientIp: string;
    distinct404: number;
    total404: number;
    firstTs: number;
    lastTs: number;
    country: string | null;
  }[];

  const sampleStmt = db.prepare(
    `SELECT DISTINCT uri_stem FROM entries
     WHERE client_ip = ? AND status = 404 AND uri_stem IS NOT NULL LIMIT 8`,
  );

  return rows.map((r) => {
    const severity: Severity =
      r.distinct404 >= 100 ? "critical" : r.distinct404 >= 50 ? "high" : r.distinct404 >= 25 ? "medium" : "low";
    const samples = (sampleStmt.all(r.clientIp) as { uri_stem: string }[]).map((s) => s.uri_stem);
    return {
      type: "path-probing",
      severity,
      clientIp: r.clientIp,
      title: `Path probing from ${r.clientIp}`,
      detail: `${r.distinct404} distinct 404 paths (${r.total404} total 404s) — likely scanning for hidden files/endpoints.`,
      count: r.distinct404,
      firstTs: r.firstTs,
      lastTs: r.lastTs,
      samples,
      country: r.country,
    };
  });
}

function detectScannerUserAgents(): AttackFinding[] {
  const db = getDb();
  const likeClause = SCANNER_SIGNATURES.map(() => "lower(user_agent) LIKE ?").join(" OR ");
  const likeParams = SCANNER_SIGNATURES.map((s) => `%${s}%`);

  const rows = db
    .prepare(
      `SELECT client_ip AS clientIp, user_agent AS userAgent,
              COUNT(*) AS cnt, MIN(ts) AS firstTs, MAX(ts) AS lastTs,
              (SELECT country FROM ip_geo WHERE ip = entries.client_ip) AS country
       FROM entries
       WHERE user_agent IS NOT NULL AND (${likeClause})
       GROUP BY client_ip, user_agent
       ORDER BY cnt DESC
       LIMIT 50`,
    )
    .all(...likeParams) as {
    clientIp: string;
    userAgent: string;
    cnt: number;
    firstTs: number;
    lastTs: number;
    country: string | null;
  }[];

  return rows.map((r) => {
    const ua = r.userAgent.toLowerCase();
    const matched = SCANNER_SIGNATURES.find((s) => ua.includes(s)) ?? "scanner";
    const severity: Severity = AGGRESSIVE.has(matched)
      ? "high"
      : r.cnt >= 200
        ? "medium"
        : "low";
    return {
      type: "scanner-ua",
      severity,
      clientIp: r.clientIp,
      title: `Scanner signature "${matched}" from ${r.clientIp}`,
      detail: `${r.cnt} requests with a known scanner user-agent.`,
      count: r.cnt,
      firstTs: r.firstTs,
      lastTs: r.lastTs,
      samples: [r.userAgent],
      country: r.country,
    };
  });
}

function detectAuthBruteForce(): AttackFinding[] {
  const db = getDb();
  const likeClause = AUTH_PATTERNS.map(() => "lower(uri_stem) LIKE ?").join(" OR ");

  const rows = db
    .prepare(
      `SELECT client_ip AS clientIp, uri_stem AS uriStem,
              COUNT(*) AS attempts,
              SUM(CASE WHEN status IN (401, 403) THEN 1 ELSE 0 END) AS fails,
              MIN(ts) AS firstTs, MAX(ts) AS lastTs,
              (SELECT country FROM ip_geo WHERE ip = entries.client_ip) AS country
       FROM entries
       WHERE uri_stem IS NOT NULL AND client_ip IS NOT NULL AND (${likeClause})
       GROUP BY client_ip, uri_stem
       HAVING attempts >= 20 AND (fails >= 10 OR attempts >= 50)
       ORDER BY attempts DESC
       LIMIT 50`,
    )
    .all(...AUTH_PATTERNS) as {
    clientIp: string;
    uriStem: string;
    attempts: number;
    fails: number;
    firstTs: number;
    lastTs: number;
    country: string | null;
  }[];

  return rows.map((r) => {
    const severity: Severity =
      r.fails >= 100 ? "critical" : r.fails >= 50 ? "high" : r.attempts >= 20 ? "medium" : "low";
    return {
      type: "auth-brute-force",
      severity,
      clientIp: r.clientIp,
      title: `Possible brute force on ${r.uriStem}`,
      detail: `${r.attempts} requests to ${r.uriStem} from ${r.clientIp} (${r.fails} returned 401/403).`,
      count: r.attempts,
      firstTs: r.firstTs,
      lastTs: r.lastTs,
      samples: [r.uriStem],
      country: r.country,
    };
  });
}

function severityRank(s: Severity): number {
  return { low: 0, medium: 1, high: 2, critical: 3 }[s];
}
