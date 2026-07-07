import type { LogQuery, SpikeBand } from "@iis/shared";
import { getDb } from "../db/database.js";
import { buildFilter } from "../db/query-builder.js";

const MINUTE = 60_000;

/**
 * Detect traffic spikes on the global request-per-minute series (honouring the
 * active filter). The threshold is dynamic — mean + 3σ with a small floor —
 * and contiguous over-threshold minutes (allowing a one-minute gap) are merged
 * into bands. These render as red shaded regions on the traffic timeline.
 */
export function detectSpikes(q: LogQuery): SpikeBand[] {
  const db = getDb();
  const { where, params } = buildFilter(q);

  const rows = db
    .prepare(
      `SELECT (ts / ${MINUTE}) * ${MINUTE} AS minute, COUNT(*) AS c
       FROM entries WHERE ${where}
       GROUP BY minute ORDER BY minute`,
    )
    .all(...params) as { minute: number; c: number }[];

  if (rows.length < 3) return [];

  const counts = rows.map((r) => r.c);
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  const variance =
    counts.reduce((a, b) => a + (b - mean) ** 2, 0) / counts.length;
  const stddev = Math.sqrt(variance);
  const threshold = Math.max(mean + 3 * stddev, mean * 2, 30);

  const bands: SpikeBand[] = [];
  let current: SpikeBand | null = null;
  let lastOverIdx = -2;

  for (let i = 0; i < rows.length; i++) {
    const { minute, c } = rows[i];
    if (c >= threshold) {
      if (current && i - lastOverIdx <= 2) {
        // Extend the current band (contiguous or one-minute gap).
        current.to = minute + MINUTE;
        current.peakRpm = Math.max(current.peakRpm, c);
      } else {
        if (current) bands.push(current);
        current = { from: minute, to: minute + MINUTE, peakRpm: c, threshold: Math.round(threshold) };
      }
      lastOverIdx = i;
    }
  }
  if (current) bands.push(current);
  return bands;
}
