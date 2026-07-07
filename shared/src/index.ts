// Shared domain & API types for the IIS Log Viewer.
// This package is the single source of truth for the client/server contract.

/** Canonical IIS W3C extended log fields we persist. Raw extras are kept in `extra`. */
export interface LogEntry {
  id: number;
  /** Source log file id (FK to log_files). */
  fileId: number;
  /** Epoch milliseconds (UTC) derived from `date` + `time` fields. */
  ts: number;
  /** s-ip — server IP. */
  serverIp: string | null;
  /** cs-method — HTTP method. */
  method: string | null;
  /** cs-uri-stem — requested path. */
  uriStem: string | null;
  /** cs-uri-query — query string. */
  uriQuery: string | null;
  /** s-port — server port. */
  port: number | null;
  /** cs-username — authenticated user, if any. */
  username: string | null;
  /** c-ip — client IP. */
  clientIp: string | null;
  /** cs(User-Agent). */
  userAgent: string | null;
  /** cs(Referer). */
  referer: string | null;
  /** cs-host. */
  host: string | null;
  /** sc-status — HTTP status. */
  status: number | null;
  /** sc-substatus. */
  subStatus: number | null;
  /** sc-win32-status. */
  win32Status: number | null;
  /** sc-bytes — bytes sent. */
  scBytes: number | null;
  /** cs-bytes — bytes received. */
  csBytes: number | null;
  /** time-taken (ms). */
  timeTaken: number | null;
  /** Any fields present in the log not mapped above, as a JSON object. */
  extra: Record<string, string> | null;
}

/** Sort directions for grid queries. */
export type SortDir = "asc" | "desc";

/** Columns that can be sorted/filtered in the grid. */
export type SortableColumn =
  | "ts"
  | "clientIp"
  | "method"
  | "uriStem"
  | "status"
  | "timeTaken"
  | "scBytes";

/** Query parameters for the main log grid. */
export interface LogQuery {
  /** Full-text search across uri/query/user-agent/referer (FTS5). */
  search?: string;
  clientIp?: string;
  method?: string;
  /** Exact status (e.g. 404) or class shorthand like "4xx"/"5xx". */
  status?: string;
  uriContains?: string;
  /** ISO timestamp or epoch ms lower bound (inclusive). */
  from?: number;
  /** ISO timestamp or epoch ms upper bound (exclusive). */
  to?: number;
  /** ISO 3166-1 alpha-2 country code (requires GeoIP resolution). */
  country?: string;
  fileId?: number;
  sort?: SortableColumn;
  dir?: SortDir;
  /** Zero-based offset for pagination. */
  offset?: number;
  /** Page size (server clamps to a max). */
  limit?: number;
}

export interface LogQueryResult {
  rows: LogEntry[];
  /** Total rows matching the filter (for the virtualiser's scroll height). */
  total: number;
  offset: number;
  limit: number;
}

// ---------- Local IIS archive (directory of site folders) ----------

/** One IIS site = one subfolder under the configured log root. */
export interface IisSite {
  /** Folder name (e.g. "W3SVC1" or a friendly site name). */
  name: string;
  /** Absolute path to the site folder. */
  path: string;
  /** Number of daily log files detected. */
  fileCount: number;
  totalBytes: number;
  /** Distinct archive dates (YYYY-MM-DD). */
  dateCount: number;
  firstDate: string | null;
  lastDate: string | null;
}

export interface SiteListResult {
  /** The resolved root directory that was scanned. */
  root: string;
  exists: boolean;
  sites: IisSite[];
}

/** One archive date within a site (may span multiple hourly-rotated files). */
export interface SiteDateEntry {
  /** YYYY-MM-DD. */
  date: string;
  files: { name: string; sizeBytes: number }[];
  totalBytes: number;
  /** True if this site+date has already been ingested. */
  loaded: boolean;
}

export interface SiteDatesResult {
  root: string;
  site: string;
  dates: SiteDateEntry[];
}

export interface LogFile {
  id: number;
  name: string;
  /** Absolute path on disk, if ingested from a watched/known path. */
  path: string | null;
  sizeBytes: number;
  entryCount: number;
  /** Epoch ms of earliest/latest entry. */
  firstTs: number | null;
  lastTs: number | null;
  ingestedAt: number;
  /** Whether geo resolution has completed for this file's IPs. */
  geoResolved: boolean;
}

export type IngestPhase = "queued" | "parsing" | "indexing" | "done" | "error";

export interface IngestProgress {
  jobId: string;
  fileName: string;
  phase: IngestPhase;
  bytesProcessed: number;
  bytesTotal: number;
  linesParsed: number;
  entriesInserted: number;
  errorCount: number;
  error?: string;
  fileId?: number;
}

// ---------- Analytics ----------

export interface TimelineBucket {
  /** Bucket start, epoch ms. */
  ts: number;
  requests: number;
  errors: number; // 4xx + 5xx
  avgTimeTaken: number;
  bytesSent: number;
}

export type TimelineInterval = "minute" | "hour" | "day";

export interface TimelineResult {
  interval: TimelineInterval;
  buckets: TimelineBucket[];
  /** Spike windows where req/min crossed the dynamic threshold (Phase 3). */
  spikes: SpikeBand[];
}

export interface TopItem {
  key: string;
  count: number;
  /** Optional secondary metric, e.g. bytes or error share. */
  secondary?: number;
}

export interface OverviewStats {
  totalRequests: number;
  uniqueClients: number;
  errorRate: number; // 0..1
  avgTimeTaken: number;
  totalBytes: number;
  firstTs: number | null;
  lastTs: number | null;
  topPaths: TopItem[];
  topClients: TopItem[];
  topStatus: TopItem[];
  topUserAgents: TopItem[];
}

// ---------- GeoIP ----------

export interface CountryAggregate {
  /** ISO 3166-1 alpha-2. */
  country: string;
  countryName: string;
  requests: number;
  uniqueClients: number;
}

export interface CityPoint {
  lat: number;
  lon: number;
  city: string | null;
  country: string;
  requests: number;
}

export interface GeoResult {
  countries: CountryAggregate[];
  cities: CityPoint[];
  /** Requests whose IP could not be resolved (private ranges, missing DB). */
  unresolved: number;
  /** False when no MaxMind database is installed. */
  available: boolean;
}

// ---------- Security / DDoS ----------

export interface SpikeBand {
  /** Window start/end, epoch ms. */
  from: number;
  to: number;
  /** Peak requests/minute observed in the window. */
  peakRpm: number;
  /** Threshold that was crossed. */
  threshold: number;
}

export interface RateOffender {
  clientIp: string;
  /** Highest 60s rolling request count for this IP. */
  peakRps60: number;
  totalRequests: number;
  /** Window (epoch ms) where the peak occurred. */
  peakWindowStart: number;
  country?: string | null;
}

export type AttackType =
  | "path-probing"
  | "scanner-ua"
  | "auth-brute-force"
  | "rate-spike";

export type Severity = "low" | "medium" | "high" | "critical";

export interface AttackFinding {
  type: AttackType;
  severity: Severity;
  clientIp: string;
  title: string;
  detail: string;
  /** Representative evidence rows / counts. */
  count: number;
  firstTs: number;
  lastTs: number;
  samples: string[];
  country?: string | null;
}

export interface SecurityReport {
  offenders: RateOffender[];
  findings: AttackFinding[];
  /** Threshold (req/60s) used to flag rate offenders. */
  rateThreshold: number;
}

// ---------- Live tail ----------

export type WsServerMessage =
  | { type: "ingest"; progress: IngestProgress }
  | { type: "tail"; entries: LogEntry[] }
  | { type: "tail-status"; watching: boolean; path: string | null }
  | { type: "error"; message: string };

export type WsClientMessage =
  | { type: "tail-start"; path: string }
  | { type: "tail-stop" };

// ---------- Export ----------

export type ExportFormat = "csv" | "pdf";
