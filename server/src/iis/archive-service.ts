import fs from "node:fs";
import path from "node:path";
import type { IisSite, SiteDateEntry, SiteDatesResult, SiteListResult } from "@iis/shared";
import { config } from "../config.js";
import { getDb } from "../db/database.js";

const LOG_EXT = /\.log$/i;

/**
 * Extract the archive date (YYYY-MM-DD) from an IIS log filename.
 * Handles the standard daily `u_exYYMMDD.log` and hourly `u_exYYMMDDHH.log`
 * patterns (also `ex`/`in`/`nc` prefixes), falling back to the first 6-digit
 * run before `.log`. Returns null if no plausible date is present.
 */
export function parseLogDate(filename: string): string | null {
  const m =
    /^(?:u_)?(?:ex|in|nc|ncsa)?(\d{6})(\d{2})?\.log$/i.exec(filename) ??
    /(\d{6})(?:\d{2})?\.log$/i.exec(filename);
  if (!m) return null;
  const d = m[1];
  const yy = Number(d.slice(0, 2));
  const mm = Number(d.slice(2, 4));
  const dd = Number(d.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const year = 2000 + yy;
  return `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/** Display name for an import sourced from the archive browser. */
export function importName(site: string, date?: string): string {
  return date ? `${site} · ${date}` : `${site} · all dates`;
}

function resolveRoot(rootInput?: string): string {
  return path.resolve(rootInput && rootInput.trim() ? rootInput : config.defaultLogRoot);
}

/** Restrict the site to a single path segment to prevent traversal. */
function siteDirOf(root: string, site: string): string {
  return path.join(root, path.basename(site));
}

function logFilesIn(dir: string): { name: string; size: number; date: string | null }[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: { name: string; size: number; date: string | null }[] = [];
  for (const name of names) {
    if (!LOG_EXT.test(name)) continue;
    const full = path.join(dir, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    out.push({ name, size: st.size, date: parseLogDate(name) });
  }
  return out;
}

export function listSites(rootInput?: string): SiteListResult {
  const root = resolveRoot(rootInput);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return { root, exists: false, sites: [] };
  }

  const sites: IisSite[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const files = logFilesIn(dir);
    if (files.length === 0) continue;
    const dates = [...new Set(files.map((f) => f.date).filter((d): d is string => !!d))].sort();
    sites.push({
      name: entry.name,
      path: dir,
      fileCount: files.length,
      totalBytes: files.reduce((s, f) => s + f.size, 0),
      dateCount: dates.length,
      firstDate: dates[0] ?? null,
      lastDate: dates[dates.length - 1] ?? null,
    });
  }
  sites.sort((a, b) => a.name.localeCompare(b.name));
  return { root, exists: true, sites };
}

export function listDates(rootInput: string | undefined, site: string): SiteDatesResult {
  const root = resolveRoot(rootInput);
  const dir = siteDirOf(root, site);
  const files = logFilesIn(dir).filter((f) => f.date);

  // Which (site, date) imports already exist in the DB?
  const loadedNames = new Set(
    (getDb().prepare("SELECT name FROM log_files").all() as { name: string }[]).map((r) => r.name),
  );

  const byDate = new Map<string, SiteDateEntry>();
  for (const f of files) {
    const date = f.date!;
    const e =
      byDate.get(date) ??
      { date, files: [], totalBytes: 0, loaded: loadedNames.has(importName(site, date)) };
    e.files.push({ name: f.name, sizeBytes: f.size });
    e.totalBytes += f.size;
    byDate.set(date, e);
  }

  const dates = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date)); // newest first
  return { root, site: path.basename(site), dates };
}

/** Resolve the absolute file paths to ingest for a site (optionally one date). */
export function resolveFilesForDate(
  rootInput: string | undefined,
  site: string,
  date?: string,
): { files: string[]; siteDir: string } {
  const root = resolveRoot(rootInput);
  const siteDir = siteDirOf(root, site);
  const files = logFilesIn(siteDir)
    .filter((f) => f.date && (!date || f.date === date))
    .sort((a, b) => a.name.localeCompare(b.name)) // chronological for hourly files
    .map((f) => path.join(siteDir, f.name));
  return { files, siteDir };
}
