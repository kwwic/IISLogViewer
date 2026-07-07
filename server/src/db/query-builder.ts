import type { LogQuery, SortableColumn } from "@iis/shared";

export interface BuiltFilter {
  /** SQL WHERE body (without the `WHERE` keyword), always non-empty. */
  where: string;
  params: unknown[];
}

const SORT_COLUMNS: Record<SortableColumn, string> = {
  ts: "ts",
  clientIp: "client_ip",
  method: "method",
  uriStem: "uri_stem",
  status: "status",
  timeTaken: "time_taken",
  scBytes: "sc_bytes",
};

/**
 * Build a safe FTS5 MATCH expression from free user text: each whitespace term
 * becomes a quoted prefix token, ANDed together. Quoting neutralises FTS5
 * operators so arbitrary input never produces a syntax error.
 */
export function toFtsMatch(search: string): string | null {
  const terms = search
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => `"${t.replace(/"/g, '""')}"*`);
  return terms.length > 0 ? terms.join(" ") : null;
}

/** Translate a LogQuery's filter fields into a WHERE clause + bound params. */
export function buildFilter(q: LogQuery): BuiltFilter {
  const clauses: string[] = ["1=1"];
  const params: unknown[] = [];

  if (q.search) {
    const match = toFtsMatch(q.search);
    if (match) {
      clauses.push("entries.id IN (SELECT rowid FROM entries_fts WHERE entries_fts MATCH ?)");
      params.push(match);
    }
  }
  if (q.clientIp) {
    clauses.push("entries.client_ip = ?");
    params.push(q.clientIp);
  }
  if (q.method) {
    clauses.push("entries.method = ?");
    params.push(q.method.toUpperCase());
  }
  if (q.status) {
    const classMatch = /^([1-5])xx$/i.exec(q.status);
    if (classMatch) {
      const base = Number(classMatch[1]) * 100;
      clauses.push("entries.status >= ? AND entries.status < ?");
      params.push(base, base + 100);
    } else {
      clauses.push("entries.status = ?");
      params.push(Number(q.status));
    }
  }
  if (q.uriContains) {
    clauses.push("entries.uri_stem LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(q.uriContains)}%`);
  }
  if (typeof q.from === "number") {
    clauses.push("entries.ts >= ?");
    params.push(q.from);
  }
  if (typeof q.to === "number") {
    clauses.push("entries.ts < ?");
    params.push(q.to);
  }
  if (q.country) {
    clauses.push("entries.client_ip IN (SELECT ip FROM ip_geo WHERE country = ?)");
    params.push(q.country.toUpperCase());
  }
  if (typeof q.fileId === "number") {
    clauses.push("entries.file_id = ?");
    params.push(q.fileId);
  }

  return { where: clauses.join(" AND "), params };
}

export function buildOrderBy(q: LogQuery): string {
  const col = q.sort && SORT_COLUMNS[q.sort] ? SORT_COLUMNS[q.sort] : "ts";
  const dir = q.dir === "asc" ? "ASC" : "DESC";
  // Stable tiebreak on id so pagination is deterministic.
  return `ORDER BY ${col} ${dir}, id ${dir}`;
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}
