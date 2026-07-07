export const fmtNum = (n: number): string => n.toLocaleString();

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

export function fmtTime(ts: number): string {
  return new Date(ts).toISOString().replace("T", " ").slice(0, 19);
}

export function fmtClock(ts: number): string {
  return new Date(ts).toISOString().slice(11, 19);
}

/** Colour for an HTTP status code (theme tokens defined in index.css). */
export function statusColor(status: number | null): string {
  if (status == null) return "var(--muted-foreground)";
  if (status < 300) return "var(--ok)";
  if (status < 400) return "var(--info)";
  if (status < 500) return "var(--warn)";
  return "var(--err)";
}

export function severityColor(s: string): string {
  return (
    {
      low: "var(--muted-foreground)",
      medium: "var(--warn)",
      high: "oklch(0.7 0.18 50)",
      critical: "var(--err)",
    }[s] ?? "var(--muted-foreground)"
  );
}
