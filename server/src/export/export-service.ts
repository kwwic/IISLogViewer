import type { Response } from "express";
import PDFDocument from "pdfkit";
import type { LogQuery } from "@iis/shared";
import { getDb, rowToEntry, type EntryRow } from "../db/database.js";
import { buildFilter, buildOrderBy } from "../db/query-builder.js";
import { getOverview } from "../analytics/analytics-service.js";
import { getSecurityReport } from "../security/ddos-service.js";

const CSV_COLUMNS: [string, (e: ReturnType<typeof rowToEntry>) => unknown][] = [
  ["timestamp", (e) => new Date(e.ts).toISOString()],
  ["client_ip", (e) => e.clientIp],
  ["method", (e) => e.method],
  ["uri_stem", (e) => e.uriStem],
  ["uri_query", (e) => e.uriQuery],
  ["status", (e) => e.status],
  ["sub_status", (e) => e.subStatus],
  ["sc_bytes", (e) => e.scBytes],
  ["time_taken", (e) => e.timeTaken],
  ["user_agent", (e) => e.userAgent],
  ["referer", (e) => e.referer],
  ["host", (e) => e.host],
];

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Stream the filtered result set as CSV directly to the response. */
export function exportCsv(q: LogQuery, res: Response): void {
  const db = getDb();
  const { where, params } = buildFilter(q);
  const orderBy = buildOrderBy(q);

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="iis-logs-${Date.now()}.csv"`);
  res.write(CSV_COLUMNS.map(([h]) => h).join(",") + "\n");

  const stmt = db.prepare(`SELECT * FROM entries WHERE ${where} ${orderBy}`);
  for (const row of stmt.iterate(...params) as IterableIterator<EntryRow>) {
    const e = rowToEntry(row);
    res.write(CSV_COLUMNS.map(([, fn]) => csvCell(fn(e))).join(",") + "\n");
  }
  res.end();
}

/** Stream a PDF summary report (overview + top lists + security findings). */
export function exportPdf(q: LogQuery, res: Response): void {
  const overview = getOverview(q);
  const security = getSecurityReport();

  const doc = new PDFDocument({ margin: 48, size: "A4" });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="iis-report-${Date.now()}.pdf"`);
  doc.pipe(res);

  const heading = (t: string) => doc.moveDown(0.8).fontSize(15).fillColor("#1a1a1a").text(t);
  const line = (t: string) => doc.fontSize(10).fillColor("#333").text(t);

  doc.fontSize(22).fillColor("#0b5cad").text("IIS Log Analysis Report");
  doc.fontSize(9).fillColor("#777").text(new Date().toISOString());

  heading("Overview");
  const range =
    overview.firstTs && overview.lastTs
      ? `${new Date(overview.firstTs).toISOString()}  →  ${new Date(overview.lastTs).toISOString()}`
      : "n/a";
  line(`Time range: ${range}`);
  line(`Total requests: ${overview.totalRequests.toLocaleString()}`);
  line(`Unique clients: ${overview.uniqueClients.toLocaleString()}`);
  line(`Error rate: ${(overview.errorRate * 100).toFixed(2)}%`);
  line(`Avg time-taken: ${overview.avgTimeTaken.toFixed(1)} ms`);
  line(`Bytes sent: ${(overview.totalBytes / 1_048_576).toFixed(1)} MiB`);

  heading("Top paths");
  overview.topPaths.forEach((p) => line(`${p.count.toString().padStart(8)}  ${p.key}`));

  heading("Top clients");
  overview.topClients.forEach((p) => line(`${p.count.toString().padStart(8)}  ${p.key}`));

  heading("Top status codes");
  overview.topStatus.forEach((p) => line(`${p.count.toString().padStart(8)}  ${p.key}`));

  heading(`Security findings (${security.findings.length})`);
  if (security.findings.length === 0) line("No notable findings.");
  security.findings.slice(0, 30).forEach((f) => {
    doc.moveDown(0.3).fontSize(10).fillColor(severityColor(f.severity)).text(`[${f.severity.toUpperCase()}] ${f.title}`);
    doc.fontSize(9).fillColor("#555").text(f.detail);
  });

  doc.end();
}

function severityColor(s: string): string {
  return { low: "#6b7280", medium: "#b45309", high: "#c2410c", critical: "#b91c1c" }[s] ?? "#333";
}
