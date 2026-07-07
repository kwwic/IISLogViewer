// Streaming parser for IIS W3C Extended Log Format.
//
// W3C logs are whitespace-delimited with `#`-prefixed directive lines. The
// active column order is defined by the most recent `#Fields:` directive and
// may change mid-file. A literal `-` denotes an absent value. Text fields
// (user-agent, referer) are URL-encoded, so values never contain spaces and a
// simple whitespace split is sufficient and correct.
//
// The parser is fed one line at a time and is reused by both the ingest worker
// and the live-tail watcher.

/** A parsed entry, ready for insertion (snake_case to match DB columns). */
export interface ParsedEntry {
  ts: number;
  server_ip: string | null;
  method: string | null;
  uri_stem: string | null;
  uri_query: string | null;
  port: number | null;
  username: string | null;
  client_ip: string | null;
  user_agent: string | null;
  referer: string | null;
  host: string | null;
  status: number | null;
  sub_status: number | null;
  win32_status: number | null;
  sc_bytes: number | null;
  cs_bytes: number | null;
  time_taken: number | null;
  extra: Record<string, string> | null;
}

/** Maps a canonical entry property to the W3C field token(s) that fill it. */
const FIELD_MAP: Record<string, keyof ParsedEntry> = {
  "s-ip": "server_ip",
  "cs-method": "method",
  "cs-uri-stem": "uri_stem",
  "cs-uri-query": "uri_query",
  "s-port": "port",
  "cs-username": "username",
  "c-ip": "client_ip",
  "cs(user-agent)": "user_agent",
  "cs(referer)": "referer",
  "cs-host": "host",
  "cs(host)": "host",
  "sc-status": "status",
  "sc-substatus": "sub_status",
  "sc-win32-status": "win32_status",
  "sc-bytes": "sc_bytes",
  "cs-bytes": "cs_bytes",
  "time-taken": "time_taken",
};

const NUMERIC = new Set<keyof ParsedEntry>([
  "port",
  "status",
  "sub_status",
  "win32_status",
  "sc_bytes",
  "cs_bytes",
  "time_taken",
]);

function nullable(v: string | undefined): string | null {
  if (v === undefined || v === "-" || v === "") return null;
  return v;
}

function urlDecode(v: string | null): string | null {
  if (v == null) return null;
  const replaced = v.replace(/\+/g, " ");
  try {
    return decodeURIComponent(replaced);
  } catch {
    return replaced;
  }
}

export class W3CParser {
  /** Current column order from the latest `#Fields:` directive. */
  private fields: string[] = [];
  /** Fallback date from a `#Date:` directive, used if rows lack a date field. */
  private fallbackDate: string | null = null;

  /** Number of data lines that failed to parse. */
  errorCount = 0;

  /** True once a `#Fields:` directive has been seen. */
  get hasFields(): boolean {
    return this.fields.length > 0;
  }

  /**
   * Parse one raw line. Returns a ParsedEntry for data rows, or `null` for
   * directive/blank lines (and unparseable rows, which increment errorCount).
   */
  parseLine(rawLine: string): ParsedEntry | null {
    const line = rawLine.replace(/\r$/, "");
    if (line.length === 0) return null;

    if (line.startsWith("#")) {
      this.handleDirective(line);
      return null;
    }

    if (this.fields.length === 0) {
      // Data before any #Fields: — cannot map columns.
      this.errorCount++;
      return null;
    }

    const values = line.split(/\s+/);
    try {
      return this.mapRow(values);
    } catch {
      this.errorCount++;
      return null;
    }
  }

  private handleDirective(line: string): void {
    const lower = line.toLowerCase();
    if (lower.startsWith("#fields:")) {
      const spec = line.slice(line.indexOf(":") + 1).trim();
      this.fields = spec.split(/\s+/).map((f) => f.toLowerCase());
    } else if (lower.startsWith("#date:")) {
      // e.g. "#Date: 2026-06-15 00:00:00" — keep the date part as fallback.
      const rest = line.slice(line.indexOf(":") + 1).trim();
      this.fallbackDate = rest.split(/\s+/)[0] ?? null;
    }
  }

  private mapRow(values: string[]): ParsedEntry | null {
    const entry: ParsedEntry = {
      ts: 0,
      server_ip: null,
      method: null,
      uri_stem: null,
      uri_query: null,
      port: null,
      username: null,
      client_ip: null,
      user_agent: null,
      referer: null,
      host: null,
      status: null,
      sub_status: null,
      win32_status: null,
      sc_bytes: null,
      cs_bytes: null,
      time_taken: null,
      extra: null,
    };

    let date: string | null = null;
    let time: string | null = null;
    const extra: Record<string, string> = {};

    for (let i = 0; i < this.fields.length; i++) {
      const field = this.fields[i];
      const raw = nullable(values[i]);

      if (field === "date") {
        date = raw;
        continue;
      }
      if (field === "time") {
        time = raw;
        continue;
      }

      const target = FIELD_MAP[field];
      if (!target) {
        if (raw !== null) extra[field] = raw;
        continue;
      }

      const sink = entry as unknown as Record<string, unknown>;
      if (NUMERIC.has(target)) {
        const n = raw === null ? null : Number.parseInt(raw, 10);
        sink[target] = Number.isNaN(n as number) ? null : n;
      } else if (target === "user_agent" || target === "referer") {
        sink[target] = urlDecode(raw);
      } else {
        sink[target] = raw;
      }
    }

    entry.ts = this.computeTs(date, time);
    entry.extra = Object.keys(extra).length > 0 ? extra : null;
    return entry;
  }

  private computeTs(date: string | null, time: string | null): number {
    const d = date ?? this.fallbackDate;
    if (!d) return Date.now();
    const t = time ?? "00:00:00";
    // IIS W3C timestamps are UTC.
    const ms = Date.parse(`${d}T${t}Z`);
    return Number.isNaN(ms) ? Date.now() : ms;
  }
}
