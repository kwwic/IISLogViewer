// Generates a sample IIS archive directory: one folder per site, each with
// daily-rotated `u_exYYMMDD.log` files. Different dates carry different attack
// signatures so on-demand date loading is easy to demonstrate.
// Usage: npm run gen:sites [daysPerSite]
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";

const FIELDS =
  "date time s-ip cs-method cs-uri-stem cs-uri-query s-port cs-username c-ip cs(User-Agent) cs(Referer) sc-status sc-substatus sc-win32-status sc-bytes cs-bytes time-taken";

const SERVER_IP = "10.0.0.5";
const PATHS = ["/", "/index.html", "/products", "/about", "/contact", "/api/v1/items", "/static/app.js", "/search", "/blog/post-1"];
const UAS = [
  "Mozilla/5.0+(Windows+NT+10.0;+Win64;+x64)+Chrome/124.0+Safari/537.36",
  "Mozilla/5.0+(Macintosh;+Intel+Mac+OS+X+10_15_7)+Safari/605.1.15",
  "Googlebot/2.1+(+http://www.google.com/bot.html)",
];
const IPS = Array.from({ length: 300 }, () => `${ri(11, 223)}.${ri(0, 255)}.${ri(0, 255)}.${ri(1, 254)}`);

function ri(a: number, b: number): number {
  return a + Math.floor(Math.random() * (b - a + 1));
}
function pick<T>(a: T[]): T {
  return a[ri(0, a.length - 1)];
}

function clock(secOfDay: number): string {
  const h = Math.floor(secOfDay / 3600);
  const m = Math.floor((secOfDay % 3600) / 60);
  const s = secOfDay % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

function row(date: string, secOfDay: number, o: {
  method?: string; uri: string; query?: string; ip: string; ua: string; status: number;
}): string {
  return [
    date, clock(secOfDay), SERVER_IP, o.method ?? "GET", o.uri, o.query ?? "-", "443", "-",
    o.ip, o.ua, "-", String(o.status), "0", "0", String(ri(200, 8000)), String(ri(80, 600)), String(ri(1, 250)),
  ].join(" ");
}

/** Build one day's worth of lines for a site, with optional injected attacks. */
function dayLines(date: string, baseline: number, attacks: ("ddos" | "probe" | "scanner" | "brute")[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < baseline; i++) {
    const roll = Math.random();
    const status = roll < 0.9 ? 200 : roll < 0.96 ? 304 : roll < 0.99 ? 404 : 500;
    lines.push(row(date, ri(0, 86399), { uri: pick(PATHS), ip: pick(IPS), ua: pick(UAS), status }));
  }
  if (attacks.includes("ddos")) {
    const start = ri(30000, 60000);
    for (let i = 0; i < 2500; i++) lines.push(row(date, start + ri(0, 80), { uri: "/", ip: "185.220.101.45", ua: "Mozilla/5.0+(compatible)", status: 200 }));
  }
  if (attacks.includes("probe")) {
    for (let i = 0; i < 180; i++) lines.push(row(date, 40000 + i, { uri: `/${pick(["admin", "backup", ".env", "config"])}/${Math.random().toString(36).slice(2, 8)}.php`, ip: "45.143.200.12", ua: "Mozilla/5.0+(X11;+Linux)", status: 404 }));
  }
  if (attacks.includes("scanner")) {
    for (let i = 0; i < 300; i++) lines.push(row(date, 50000 + i, { uri: "/search", query: "id=1'+OR+'1'='1", ip: "193.27.228.77", ua: "sqlmap/1.7.2#stable+(http://sqlmap.org)", status: pick([200, 500, 403]) }));
  }
  if (attacks.includes("brute")) {
    for (let i = 0; i < 250; i++) lines.push(row(date, 60000 + i * 2, { method: "POST", uri: "/admin/login", ip: "5.188.206.18", ua: "python-requests/2.31.0", status: i % 50 === 49 ? 302 : 401 }));
  }
  lines.sort();
  return lines;
}

const days = Number(process.argv[2] ?? 6);
const baseDate = new Date(Date.UTC(2026, 5, 15)); // ends 2026-06-15
const root = config.defaultLogRoot;

// site name -> which day-offsets get which attacks
const sites: Record<string, Record<number, ("ddos" | "probe" | "scanner" | "brute")[]>> = {
  W3SVC1: { 0: ["ddos", "scanner"], 2: ["scanner"] },
  W3SVC2: { 1: ["probe", "brute"], 0: ["brute"] },
};

let total = 0;
for (const [site, attackMap] of Object.entries(sites)) {
  const dir = path.join(root, site);
  fs.mkdirSync(dir, { recursive: true });
  for (let off = 0; off < days; off++) {
    const d = new Date(baseDate.getTime() - off * 86_400_000);
    const iso = d.toISOString().slice(0, 10);
    const yy = iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10); // YYMMDD
    const file = path.join(dir, `u_ex${yy}.log`);
    const header = [
      "#Software: Microsoft Internet Information Services 10.0",
      "#Version: 1.0",
      `#Date: ${iso} 00:00:00`,
      `#Fields: ${FIELDS}`,
    ];
    const body = dayLines(iso, ri(2500, 3500), attackMap[off] ?? []);
    fs.writeFileSync(file, header.concat(body).join("\n") + "\n");
    total += body.length;
  }
}
console.log(`Wrote sample archive under ${root} (${Object.keys(sites).length} sites × ${days} days, ${total} entries).`);
