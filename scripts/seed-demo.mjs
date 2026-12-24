/**
 * Generates deterministic demo rows in a THROWAWAY SQLite database so the
 * situational-awareness page can be reviewed without waiting 3 days for real
 * history. Never point SOGA_DB_PATH at a production file.
 *
 * Usage:
 *   SOGA_DB_PATH=/tmp/soga-demo.db node scripts/seed-demo.mjs
 *   PORT=3200 SOGA_DB_PATH=/tmp/soga-demo.db COLLECTOR_ENABLED=0 npm start
 */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { SCHEMA_SQL } from "../src/lib/server/schema.ts";
import { DEMO_SOGA_NODE_IDS } from "./demo/mock-data.mjs";

const file = process.env.SOGA_DB_PATH;
if (!file) {
  console.error("SOGA_DB_PATH is required (use a throwaway path)");
  process.exit(2);
}
if (!/demo|tmp|test/i.test(file)) {
  console.error("Refusing to seed: SOGA_DB_PATH must look like a demo/tmp/test path");
  process.exit(2);
}
fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
const db = new DatabaseSync(file);
db.exec("PRAGMA journal_mode = WAL");
db.exec(SCHEMA_SQL);

// Tracker list from the bundled file.
const listFile = path.resolve(process.env.SOGA_TRACKER_LIST || "data/public-domains.txt");
const curated = {
  "google-analytics.com": 1, "googletagmanager.com": 1, "doubleclick.net": 1, "app-measurement.com": 1,
  "adjust.com": 1, "appsflyer.com": 1, "umeng.com": 1, "crashlytics.com": 1, "hotjar.com": 1,
};
const domains = new Map();
for (const line of fs.readFileSync(listFile, "utf8").split(/\r?\n/)) {
  if (!line || line.startsWith("#")) continue;
  const [host, cat] = line.split(",");
  const d = host.trim().toLowerCase();
  if (d.includes(".") && !domains.has(d)) domains.set(d, cat?.trim() || (curated[d] ? "analytics" : "blocklist"));
}
const insDomain = db.prepare(
  "INSERT INTO tracker_domains (domain, category, source, updated_at) VALUES (?, ?, 'bundled', ?) ON CONFLICT(domain) DO NOTHING",
);
const now = Date.now();
db.exec("BEGIN");
for (const [d, c] of domains) insDomain.run(d, c, now);
db.exec("COMMIT");

// Deterministic PRNG so runs are reproducible.
let seed = 20261224;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const trackers = [
  ["www.googletagmanager.com", "analytics"],
  ["www.google-analytics.com", "analytics"],
  ["app-measurement.com", "analytics"],
  ["googleads.g.doubleclick.net", "ads"],
  ["pagead2.googlesyndication.com", "ads"],
  ["o30969.ingest.us.sentry.io", "telemetry"],
  ["ms4.applvn.com", "ads"],
  ["beacons.gvt2.com", "analytics"],
  ["default.exp-tas.com", "blocklist"],
  ["otheve.beacon.qq.com", "blocklist"],
  ["webview.unityads.unity3d.com", "ads"],
  ["api.adjust.com", "attribution"],
  ["app.appsflyer.com", "attribution"],
  ["crashlytics.com", "telemetry"],
  ["analytics.twitter.com", "analytics"],
];
const normalHosts = [
  "github.com", "api.github.com", "chatgpt.com", "internal-api-drive-stream.feishu.cn",
  "www.youtube.com", "i.ytimg.com", "video.twimg.com", "pbs.twimg.com", "www.google.com",
  "mail.google.com", "docs.google.com", "www.baidu.com", "wx.qq.com", "f.c2r.ts.cdn.office.net",
  "b.c2r.ts.cdn.office.net", "challenges.cloudflare.com", "persistent.oaistatic.com",
  "cdn.jsdelivr.net", "registry.npmjs.org", "api.openai.com", "www.figma.com", "web.telegram.org",
];

// Same soga node ids the mock panel binds, so names resolve on every page.
const nodes = DEMO_SOGA_NODE_IDS;
const users = Array.from({ length: 240 }, (_, i) => {
  const uid = 22000 + Math.floor(rnd() * 28000) + i;
  const heavy = rnd() < 0.12;
  const trackerCount = rnd() < 0.45 ? 1 + Math.floor(rnd() * 6) : 0;
  const trackerSet = [...trackers].sort(() => rnd() - 0.5).slice(0, trackerCount);
  const hostSet = [...normalHosts].sort(() => rnd() - 0.5).slice(0, 4 + Math.floor(rnd() * 8));
  return {
    uid,
    ip: `106.${1 + Math.floor(rnd() * 250)}.${1 + Math.floor(rnd() * 250)}.${1 + Math.floor(rnd() * 250)}`,
    node: pick(nodes),
    weight: heavy ? 4 + rnd() * 8 : 1,
    trackerUser: trackerCount > 0,
    trackerSet,
    hostSet,
  };
});

const insSample = db.prepare(
  `INSERT OR IGNORE INTO samples
   (start_time,end_time,finished,network,site,node_id,user_id,user_ip,host,dest_ip,dest_port,up,down,bucket_ts,tracker,category,tracker_domain)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
);
const insTotal = db.prepare(
  `INSERT INTO totals (bucket_ts,total,up,down,collected_at) VALUES (?,?,?,?,?)
   ON CONFLICT(bucket_ts) DO UPDATE SET total=excluded.total, up=excluded.up, down=excluded.down, collected_at=excluded.collected_at`,
);
const insCycle = db.prepare(
  `INSERT INTO cycles (bucket_ts,collected_at,ok,rows) VALUES (?,?,1,?)
   ON CONFLICT(bucket_ts) DO UPDATE SET collected_at=excluded.collected_at, ok=1, rows=excluded.rows`,
);

const HOURS = Math.max(2, Math.min(72, Number(process.env.DEMO_HOURS) || 26));
const currentMinute = Math.floor(now / 60_000) * 60_000;
const start = currentMinute - HOURS * 60 * 60_000;
let sampleCount = 0;
let totalCount = 0;
db.exec("BEGIN");
for (let m = 0; m < HOURS * 60 - 1; m++) {
  const bucket = start + m * 60_000;
  const hour = new Date(bucket).getHours();
  const diurnal = 0.45 + 0.55 * Math.sin(((hour + 3) / 24) * Math.PI * 2) ** 2;
  const rows = Math.floor(140 + rnd() * 60 * diurnal);
  const exact = Math.round(rows * (55 + rnd() * 25));
  let up = 0;
  let down = 0;
  for (let i = 0; i < rows; i++) {
    const u = users[Math.floor(rnd() * users.length)];
    const isTracker = u.trackerUser && rnd() < (u.weight > 4 ? 0.28 : 0.07);
    const [host, cat] = isTracker ? u.trackerSet[Math.floor(rnd() * u.trackerSet.length)] : [u.hostSet[Math.floor(rnd() * u.hostSet.length)], "other"];
    const startTime = bucket + Math.floor(rnd() * 59_000);
    const dur = 1000 + Math.floor(rnd() * 240_000);
    const d = Math.floor((200_000 + rnd() * 40_000_000) * u.weight);
    const u2 = Math.floor(d * (0.06 + rnd() * 0.22));
    up += u2;
    down += d;
    insSample.run(
      startTime, startTime + dur, rnd() < 0.8 ? 1 : 0, rnd() < 0.92 ? "tcp" : "udp", "", u.node, u.uid, u.ip,
      isTracker ? `${rnd() < 0.5 ? "www." : ""}${host}` : host,
      `[IP_${(0x10000000 + Math.floor(rnd() * 0xeffffff)).toString(16)}]`,
      rnd() < 0.85 ? 443 : 80, u2, d, bucket, isTracker ? 1 : 0, isTracker ? cat : "other",
      isTracker ? host.replace(/^www\./, "") : "",
    );
    sampleCount++;
  }
  insTotal.run(bucket, exact, Math.round(up * 1.15), down, Date.now());
  insCycle.run(bucket, Date.now(), rows);
  totalCount++;
}
// A recent burst for a handful of users so the "10 minute multi-tracker"
// priority flag has something to show.
const burstUsers = users.filter((u) => u.trackerUser).slice(0, 6);
for (let m = 12; m >= 1; m--) {
  const bucket = currentMinute - m * 60_000;
  for (const u of burstUsers) {
    for (const [host, cat] of u.trackerSet.slice(0, 6)) {
      const startTime = bucket + Math.floor(rnd() * 50_000);
      const dur = 800 + Math.floor(rnd() * 60_000);
      const d = Math.floor(300_000 + rnd() * 6_000_000);
      const u2 = Math.floor(d * (0.02 + rnd() * 0.1));
      insSample.run(
        startTime, startTime + dur, 1, "tcp", "", u.node, u.uid, u.ip, `${rnd() < 0.5 ? "www." : ""}${host}`,
        `[IP_${(0x10000000 + Math.floor(rnd() * 0xeffffff)).toString(16)}]`, 443, u2, d, bucket, 1, cat,
        host.replace(/^www\./, ""),
      );
      sampleCount++;
    }
    insTotal.run(bucket, 9000 + Math.floor(rnd() * 3000), 1_200_000_000, 9_000_000_000, Date.now());
    insCycle.run(bucket, Date.now(), 200);
  }
}

db.exec("COMMIT");
db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
db.close();
console.log(`seeded ${sampleCount} samples / ${totalCount} minutes / ${domains.size} domains into ${file}`);
