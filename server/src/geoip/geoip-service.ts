import fs from "node:fs";
import maxmind, { type CityResponse, type Reader } from "maxmind";
import type { CityPoint, CountryAggregate, GeoResult, LogQuery } from "@iis/shared";
import { config } from "../config.js";
import { getDb } from "../db/database.js";
import { buildFilter } from "../db/query-builder.js";

let reader: Reader<CityResponse> | null = null;
let readerLoaded = false;

/** Open the GeoLite2-City database once, if it exists on disk. */
async function getReader(): Promise<Reader<CityResponse> | null> {
  if (readerLoaded) return reader;
  readerLoaded = true;
  if (!fs.existsSync(config.geoipCityDb)) {
    console.warn(
      `[geoip] No GeoLite2-City.mmdb at ${config.geoipCityDb}; geo features disabled.`,
    );
    return null;
  }
  reader = await maxmind.open<CityResponse>(config.geoipCityDb);
  console.log("[geoip] GeoLite2-City database loaded.");
  return reader;
}

export async function isGeoAvailable(): Promise<boolean> {
  return (await getReader()) !== null;
}

const CHUNK = 1000;
const yieldToLoop = () => new Promise<void>((r) => setImmediate(r));

/**
 * Batch-resolve every distinct, not-yet-cached client IP for a file and cache
 * the result in `ip_geo`. Runs after ingestion (never during), chunked with
 * event-loop yields so the server stays responsive.
 */
export async function resolveGeoForFile(fileId: number): Promise<number> {
  const r = await getReader();
  const db = getDb();
  if (!r) return 0; // No database — leave geo_resolved = 0.

  const ips = (
    db
      .prepare(
        `SELECT DISTINCT client_ip FROM entries
         WHERE file_id = ? AND client_ip IS NOT NULL
           AND client_ip NOT IN (SELECT ip FROM ip_geo)`,
      )
      .all(fileId) as { client_ip: string }[]
  ).map((row) => row.client_ip);

  const insert = db.prepare(
    `INSERT OR IGNORE INTO ip_geo (ip, country, country_name, city, lat, lon, resolved_at)
     VALUES (@ip, @country, @country_name, @city, @lat, @lon, @resolved_at)`,
  );
  const now = Date.now();

  for (let i = 0; i < ips.length; i += CHUNK) {
    const chunk = ips.slice(i, i + CHUNK);
    const tx = db.transaction(() => {
      for (const ip of chunk) {
        const res = lookup(r, ip);
        insert.run({ ip, ...res, resolved_at: now });
      }
    });
    tx();
    await yieldToLoop();
  }

  db.prepare("UPDATE log_files SET geo_resolved = 1 WHERE id = ?").run(fileId);
  console.log(`[geoip] Resolved ${ips.length} new IPs for file ${fileId}.`);
  return ips.length;
}

/**
 * Resolve geo for every file (e.g. after dropping in the MaxMind database
 * mid-session). Distinct IPs already cached in `ip_geo` are skipped.
 */
export async function resolveAllFiles(): Promise<{ resolved: number; available: boolean }> {
  const db = getDb();
  if (!(await isGeoAvailable())) return { resolved: 0, available: false };
  const files = db.prepare("SELECT id FROM log_files").all() as { id: number }[];
  let resolved = 0;
  for (const f of files) resolved += await resolveGeoForFile(f.id);
  return { resolved, available: true };
}

interface GeoFields {
  country: string | null;
  country_name: string | null;
  city: string | null;
  lat: number | null;
  lon: number | null;
}

function lookup(r: Reader<CityResponse>, ip: string): GeoFields {
  let res: CityResponse | null = null;
  try {
    res = r.get(ip);
  } catch {
    res = null;
  }
  if (!res) return { country: null, country_name: null, city: null, lat: null, lon: null };
  const country = res.country ?? res.registered_country;
  return {
    country: country?.iso_code ?? null,
    country_name: country?.names?.en ?? null,
    city: res.city?.names?.en ?? null,
    lat: res.location?.latitude ?? null,
    lon: res.location?.longitude ?? null,
  };
}

/** Aggregate the (filtered) traffic by country and city for the map. */
export async function getGeoResult(q: LogQuery): Promise<GeoResult> {
  const db = getDb();
  const available = await isGeoAvailable();
  const { where, params } = buildFilter(q);

  const countries = db
    .prepare(
      `SELECT g.country, g.country_name AS countryName,
              COUNT(*) AS requests,
              COUNT(DISTINCT entries.client_ip) AS uniqueClients
       FROM entries
       JOIN ip_geo g ON g.ip = entries.client_ip
       WHERE ${where} AND g.country IS NOT NULL
       GROUP BY g.country
       ORDER BY requests DESC`,
    )
    .all(...params) as CountryAggregate[];

  const cities = db
    .prepare(
      `SELECT g.lat, g.lon, g.city, g.country,
              COUNT(*) AS requests
       FROM entries
       JOIN ip_geo g ON g.ip = entries.client_ip
       WHERE ${where} AND g.lat IS NOT NULL AND g.lon IS NOT NULL
       GROUP BY g.lat, g.lon, g.city, g.country
       ORDER BY requests DESC
       LIMIT 2000`,
    )
    .all(...params) as CityPoint[];

  const unresolved = (
    db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM entries
         LEFT JOIN ip_geo g ON g.ip = entries.client_ip
         WHERE ${where} AND (g.country IS NULL)`,
      )
      .get(...params) as { c: number }
  ).c;

  return { countries, cities, unresolved, available };
}
