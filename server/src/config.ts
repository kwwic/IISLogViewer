import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// server/src -> project root is two levels up (works in src and dist).
const projectRoot = path.resolve(__dirname, "..", "..");

export const config = {
  // Dedicated var (not PORT) so dev-preview tooling that injects PORT for the
  // client/Vite server doesn't accidentally rebind the API server onto it.
  port: Number(process.env.SERVER_PORT ?? 4000),
  dataDir: path.join(projectRoot, "data"),
  get dbPath() {
    return path.join(this.dataDir, "iis.db");
  },
  get geoipDir() {
    return path.join(this.dataDir, "geoip");
  },
  /** Path to the MaxMind GeoLite2-City database, if present. */
  get geoipCityDb() {
    return path.join(this.geoipDir, "GeoLite2-City.mmdb");
  },
  get logsDir() {
    return path.join(this.dataDir, "logs");
  },
  /**
   * Default root for the local IIS archive browser: a directory containing one
   * subfolder per site, each with daily-rotated `u_exYYMMDD.log` files. On a
   * real IIS host this is typically `C:\inetpub\logs\LogFiles`. Override with
   * IIS_LOG_ROOT; falls back to a sample archive under `data/`.
   */
  get defaultLogRoot() {
    return process.env.IIS_LOG_ROOT ?? path.join(this.dataDir, "iis-sites");
  },
  get exportsDir() {
    return path.join(this.dataDir, "exports");
  },
  /** Default sliding-window rate threshold: requests per 60s to flag an IP. */
  rateThresholdPer60s: Number(process.env.RATE_THRESHOLD ?? 120),
  /** Max rows returned by a single grid query. */
  maxPageSize: 500,
};

/** Ensure all runtime data directories exist. */
export function ensureDataDirs(): void {
  for (const dir of [config.dataDir, config.geoipDir, config.logsDir, config.exportsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
