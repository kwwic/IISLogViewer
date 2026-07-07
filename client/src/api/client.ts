import type {
  GeoResult,
  IngestProgress,
  LogFile,
  LogQuery,
  LogQueryResult,
  OverviewStats,
  SecurityReport,
  SiteDatesResult,
  SiteListResult,
  TimelineInterval,
  TimelineResult,
} from "@iis/shared";

const BASE = "/api";

/** Serialise a LogQuery (plus extras) into a query string, dropping empties. */
export function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export const api = {
  listFiles: () => get<LogFile[]>("/files"),
  deleteFile: (id: number) =>
    fetch(`${BASE}/files/${id}`, { method: "DELETE" }).then((r) => r.json()),
  clearAllData: () => fetch(`${BASE}/data`, { method: "DELETE" }).then((r) => r.json()),

  queryLogs: (q: LogQuery) => get<LogQueryResult>(`/logs${qs(q as Record<string, unknown>)}`),
  overview: (q: LogQuery) => get<OverviewStats>(`/overview${qs(q as Record<string, unknown>)}`),
  timeline: (q: LogQuery, interval?: TimelineInterval) =>
    get<TimelineResult>(`/timeline${qs({ ...q, interval })}`),
  geo: (q: LogQuery) => get<GeoResult>(`/geo${qs(q as Record<string, unknown>)}`),
  resolveGeo: () => post<{ resolved: number; available: boolean }>("/geo/resolve"),
  security: () => get<SecurityReport>("/security"),

  ingestPath: (path: string) => post<{ jobId: string }>("/ingest", { path }),
  job: (id: string) => get<IngestProgress>(`/jobs/${id}`),

  // Local IIS archive directory
  listSites: (root?: string) => get<SiteListResult>(`/sites${qs({ root })}`),
  listSiteDates: (site: string, root?: string) =>
    get<SiteDatesResult>(`/sites/dates${qs({ site, root })}`),
  ingestSite: (site: string, date?: string, root?: string) =>
    post<{ jobId: string; fileCount: number }>("/sites/ingest", { site, date, root }),

  uploadFile: async (file: File): Promise<{ jobId: string }> => {
    const res = await fetch(`${BASE}/upload${qs({ name: file.name })}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return res.json() as Promise<{ jobId: string }>;
  },

  tailStart: (path: string) => post<{ watching: boolean; path: string }>("/tail/start", { path }),
  tailStop: () => post<{ ok: true }>("/tail/stop"),

  exportUrl: (q: LogQuery, format: "csv" | "pdf") =>
    `${BASE}/export${qs({ ...q, format })}`,
};
