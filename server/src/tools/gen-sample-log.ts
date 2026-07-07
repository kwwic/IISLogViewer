// Generates a realistic IIS W3C sample log exercising every detector:
// baseline traffic + a DDoS burst, 404 path-probing, a scanner UA, and an
// auth brute-force. Usage: npm run gen:sample [lineCount]
import fs from "node:fs";
import path from "node:path";
import { config, ensureDataDirs } from "../config.js";

const FIELDS =
  "date time s-ip cs-method cs-uri-stem cs-uri-query s-port cs-username c-ip cs(User-Agent) cs(Referer) sc-status sc-substatus sc-win32-status sc-bytes cs-bytes time-taken";

const SERVER_IP = "10.0.0.5";
const NORMAL_PATHS = [
  "/",
  "/index.html",
  "/products",
  "/products/list",
  "/about",
  "/contact",
  "/api/v1/items",
  "/api/v1/orders",
  "/static/app.js",
  "/static/style.css",
  "/images/logo.png",
  "/blog/post-1",
  "/blog/post-2",
  "/search",
];
const NORMAL_UAS = [
  "Mozilla/5.0+(Windows+NT+10.0;+Win64;+x64)+AppleWebKit/537.36+(KHTML,+like+Gecko)+Chrome/124.0+Safari/537.36",
  "Mozilla/5.0+(Macintosh;+Intel+Mac+OS+X+10_15_7)+AppleWebKit/605.1.15+(KHTML,+like+Gecko)+Version/17.0+Safari/605.1.15",
  "Mozilla/5.0+(iPhone;+CPU+iPhone+OS+17_0+like+Mac+OS+X)+AppleWebKit/605.1.15",
  "Googlebot/2.1+(+http://www.google.com/bot.html)",
];
const NORMAL_IPS = Array.from({ length: 400 }, () => randomPublicIp());

function randInt(a: number, b: number): number {
  return a + Math.floor(Math.random() * (b - a + 1));
}
function pick<T>(arr: T[]): T {
  return arr[randInt(0, arr.length - 1)];
}
function randomPublicIp(): string {
  return `${randInt(11, 223)}.${randInt(0, 255)}.${randInt(0, 255)}.${randInt(1, 254)}`;
}

const baseDate = new Date(Date.UTC(2026, 5, 15, 0, 0, 0)); // 2026-06-15 UTC

function fmt(ms: number): { date: string; time: string } {
  const d = new Date(baseDate.getTime() + ms);
  const iso = d.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

function row(offsetMs: number, opts: {
  method?: string;
  uri: string;
  query?: string;
  ip: string;
  ua: string;
  status: number;
  scBytes?: number;
  timeTaken?: number;
}): string {
  const { date, time } = fmt(offsetMs);
  const cols = [
    date,
    time,
    SERVER_IP,
    opts.method ?? "GET",
    opts.uri,
    opts.query ?? "-",
    "443",
    "-",
    opts.ip,
    opts.ua,
    "-",
    String(opts.status),
    "0",
    "0",
    String(opts.scBytes ?? randInt(200, 8000)),
    String(randInt(80, 600)),
    String(opts.timeTaken ?? randInt(1, 250)),
  ];
  return cols.join(" ");
}

function generate(targetLines: number): string[] {
  const lines: string[] = [];
  const windowMs = 120 * 60_000; // 2 hours

  // Baseline traffic.
  const baseline = Math.max(targetLines - 6000, 1000);
  for (let i = 0; i < baseline; i++) {
    const offset = randInt(0, windowMs);
    const uri = pick(NORMAL_PATHS);
    const roll = Math.random();
    const status = roll < 0.9 ? 200 : roll < 0.95 ? 304 : roll < 0.98 ? 404 : 500;
    lines.push(row(offset, { uri, ip: pick(NORMAL_IPS), ua: pick(NORMAL_UAS), status }));
  }

  // DDoS burst: one IP, ~3500 requests inside a 90s window around minute 40.
  const ddosIp = "185.220.101.45";
  const burstStart = 40 * 60_000;
  for (let i = 0; i < 3500; i++) {
    lines.push(
      row(burstStart + randInt(0, 90_000), {
        uri: "/",
        ip: ddosIp,
        ua: "Mozilla/5.0+(compatible)",
        status: 200,
        timeTaken: randInt(1, 20),
      }),
    );
  }

  // Path probing: 220 distinct non-existent paths -> 404 clustering.
  const probeIp = "45.143.200.12";
  for (let i = 0; i < 220; i++) {
    lines.push(
      row(70 * 60_000 + i * 200, {
        uri: `/${pick(["admin", "backup", "old", "wp-content", "config", ".env", "phpmyadmin"])}/${randomToken()}`,
        ip: probeIp,
        ua: "Mozilla/5.0+(X11;+Linux+x86_64)",
        status: 404,
      }),
    );
  }

  // Scanner user-agent (sqlmap).
  const scannerIp = "193.27.228.77";
  for (let i = 0; i < 400; i++) {
    lines.push(
      row(80 * 60_000 + i * 100, {
        uri: pick(["/products", "/search", "/api/v1/items"]),
        query: "id=1'+OR+'1'='1",
        ip: scannerIp,
        ua: "sqlmap/1.7.2#stable+(http://sqlmap.org)",
        status: pick([200, 500, 403]),
      }),
    );
  }

  // Auth brute force: many POSTs to /admin/login returning 401.
  const bruteIp = "5.188.206.18";
  for (let i = 0; i < 300; i++) {
    lines.push(
      row(95 * 60_000 + i * 300, {
        method: "POST",
        uri: "/admin/login",
        ip: bruteIp,
        ua: "python-requests/2.31.0",
        status: i % 50 === 49 ? 302 : 401,
      }),
    );
  }

  // Sort by timestamp for realism.
  lines.sort();
  return lines;
}

function randomToken(): string {
  return Math.random().toString(36).slice(2, 8) + pick([".php", ".bak", ".old", ".zip", ""]);
}

const count = Number(process.argv[2] ?? 50000);
ensureDataDirs();
const out = path.join(config.logsDir, "sample-iis.log");
const header = [
  "#Software: Microsoft Internet Information Services 10.0",
  "#Version: 1.0",
  `#Date: ${baseDate.toISOString().slice(0, 10)} 00:00:00`,
  `#Fields: ${FIELDS}`,
];
const body = generate(count);
fs.writeFileSync(out, header.concat(body).join("\n") + "\n");
console.log(`Wrote ${body.length} entries to ${out}`);
