import "server-only";
import { AWARENESS_RANGE_MS, type AwarenessDTO, type AwarenessDomainDTO, type AwarenessRangeKey, type AwarenessUserDTO } from "@/lib/shared/dto";
import { scoreRisk } from "@/lib/shared/risk";
import { BEHAVIOR_THRESHOLDS, detectBehaviorEvents } from "@/lib/shared/risk-events";
import type { AwarenessQuery } from "@/lib/shared/awareness-params";
import { formatShortDateTime } from "@/lib/shared/format";
import { openDb, ensureTrackerDomains } from "@/lib/server/db";
import { collectorStatus } from "@/lib/server/collector";

type SqlParam = string | number | null;

function n(v: unknown): number {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(",");
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

type CandidateRow = {
  user_id: number;
  conns: number;
  up: number;
  down: number;
  tracker_conns: number;
  malware_conns: number;
  phishing_conns: number;
  fraud_conns: number;
  scam_conns: number;
  gambling_conns: number;
  distinct_ports: number;
  distinct_ips: number;
  last_bucket: number;
};

type DetailRow = {
  tracker_domains: number;
  high_risk_domains: number;
  hosts: number;
};

function trendSpan(range: AwarenessRangeKey): number {
  if (range === "1h") return 5 * 60_000;
  if (range === "6h") return 15 * 60_000;
  return 3_600_000;
}

function labelForRange(range: AwarenessRangeKey): string {
  return range === "1h" ? "1 小时" : range === "6h" ? "6 小时" : range === "24h" ? "24 小时" : "3 天";
}

export function getAwareness(query: AwarenessQuery, now = Date.now()): AwarenessDTO {
  const db = openDb();
  try {
    ensureTrackerDomains();
  } catch {
    /* tracker list may be missing; matching simply yields nothing */
  }
  const to = Math.floor(now / 60_000) * 60_000;
  const from = to - AWARENESS_RANGE_MS[query.range];
  const warnings: string[] = [];

  const fleetRow = db
    .prepare(
      `SELECT COUNT(*) AS samples, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down,
              COALESCE(SUM(tracker),0) AS tracker,
              COUNT(DISTINCT user_id) AS users,
              COUNT(DISTINCT CASE WHEN tracker = 1 THEN user_id END) AS tracker_users,
              COUNT(DISTINCT host) AS hosts,
              COUNT(DISTINCT CASE WHEN tracker = 1 THEN tracker_domain END) AS tracker_domains
       FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?`,
    )
    .get(from, to) as Record<string, unknown>;

  const cyclesOk = n(
    (db.prepare("SELECT COUNT(*) AS c FROM cycles WHERE ok = 1 AND bucket_ts >= ? AND bucket_ts < ?").get(from, to) as {
      c: number;
    }).c,
  );
  const spanRow = db
    .prepare("SELECT MIN(bucket_ts) AS a, MAX(bucket_ts) AS b FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?")
    .get(from, to) as { a: number | null; b: number | null };
  const exactRow = db
    .prepare(
      "SELECT COUNT(*) AS minutes, COALESCE(SUM(total),0) AS total, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down FROM totals WHERE bucket_ts >= ? AND bucket_ts < ?",
    )
    .get(from, to) as Record<string, unknown>;

  const expectedCycles = Math.round(AWARENESS_RANGE_MS[query.range] / 60_000);
  const samples = n(fleetRow.samples);
  const sampledUp = n(fleetRow.up);
  const sampledDown = n(fleetRow.down);
  const trackerConnections = n(fleetRow.tracker);

  // ── Trend ────────────────────────────────────────────────────────────────
  const span = trendSpan(query.range);
  const trendRows = db
    .prepare(
      `SELECT CAST(bucket_ts / ? AS INTEGER) * ? AS ts, COUNT(*) AS sampled, COALESCE(SUM(tracker),0) AS tracker,
              COUNT(DISTINCT user_id) AS users,
              COUNT(DISTINCT CASE WHEN tracker = 1 THEN user_id END) AS tracker_users
       FROM samples WHERE bucket_ts >= ? AND bucket_ts < ?
       GROUP BY ts ORDER BY ts ASC`,
    )
    .all(span, span, from, to) as Record<string, unknown>[];
  const trend = trendRows.map((r) => ({
    ts: n(r.ts),
    sampled: n(r.sampled),
    tracker: n(r.tracker),
    users: n(r.users),
    trackerUsers: n(r.tracker_users),
  }));

  // ── Tracker domain ranking ───────────────────────────────────────────────
  const domainRows = db
    .prepare(
      `SELECT tracker_domain AS host, category, COUNT(*) AS conns, COUNT(DISTINCT user_id) AS users,
              COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
       FROM samples
       WHERE bucket_ts >= ? AND bucket_ts < ? AND tracker = 1 AND tracker_domain <> ''
       GROUP BY tracker_domain, category ORDER BY conns DESC LIMIT 20`,
    )
    .all(from, to) as Record<string, unknown>[];
  const topDomains: AwarenessDomainDTO[] = domainRows.map((r) => ({
    host: String(r.host),
    category: String(r.category),
    tracker: true,
    connections: n(r.conns),
    users: n(r.users),
    up: n(r.up),
    down: n(r.down),
  }));

  // ── User ranking ─────────────────────────────────────────────────────────
  // When searching by IP or host, resolve matching users first and then
  // aggregate each matched user's full-window metrics so trackerShare,
  // distinctHosts and trackerDomains stay on a consistent scope.
  const candidateSelect = `SELECT user_id, COUNT(*) AS conns, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down,
              COALESCE(SUM(tracker),0) AS tracker_conns,
              COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'malware' THEN 1 ELSE 0 END),0) AS malware_conns,
              COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'phishing' THEN 1 ELSE 0 END),0) AS phishing_conns,
              COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'fraud' THEN 1 ELSE 0 END),0) AS fraud_conns,
              COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'scam' THEN 1 ELSE 0 END),0) AS scam_conns,
              COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'gambling' THEN 1 ELSE 0 END),0) AS gambling_conns,
              COUNT(DISTINCT dest_port) AS distinct_ports,
              COUNT(DISTINCT dest_ip) AS distinct_ips,
              MAX(bucket_ts) AS last_bucket
       FROM samples`;
  // Pre-filter keeps tracker users and users who might trigger one of the
  // behavior categories; exact thresholds are evaluated in detectBehaviorEvents.
  const candidateHaving = `HAVING SUM(tracker) > 0
              OR COUNT(*) >= ${BEHAVIOR_THRESHOLDS.massConnections}
              OR (COUNT(DISTINCT dest_port) >= ${BEHAVIOR_THRESHOLDS.portScanPorts} AND COUNT(*) >= ${BEHAVIOR_THRESHOLDS.portScanConnections})
              OR (COUNT(DISTINCT dest_ip) >= ${BEHAVIOR_THRESHOLDS.ipScanIps} AND COUNT(*) >= ${BEHAVIOR_THRESHOLDS.ipScanConnections})
              OR (SUM(up) >= ${BEHAVIOR_THRESHOLDS.btPtMinUpBytes}
                  AND COUNT(*) >= ${BEHAVIOR_THRESHOLDS.btPtMinConnections}
                  AND SUM(up) * 100 >= (SUM(up) + SUM(down)) * ${Math.round(BEHAVIOR_THRESHOLDS.btPtMinUpShare * 100)})`;
  let candidates: CandidateRow[] = [];
  if (!query.search) {
    candidates = db
      .prepare(
        `${candidateSelect}
         WHERE bucket_ts >= ? AND bucket_ts < ?
         GROUP BY user_id
         ${candidateHaving}
         ORDER BY tracker_conns DESC, conns DESC
         LIMIT 500`,
      )
      .all(from, to) as unknown as CandidateRow[];
  } else if (/^\d{1,12}$/.test(query.search)) {
    candidates = db
      .prepare(
        `${candidateSelect}
         WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id = ?
         GROUP BY user_id
         ${candidateHaving}`,
      )
      .all(from, to, Number(query.search)) as unknown as CandidateRow[];
  } else {
    const isIp = /^\d{1,3}(?:\.\d{1,3}){1,3}$/.test(query.search) || query.search.includes(":");
    const matchClause = isIp ? "user_ip LIKE ? ESCAPE '\\'" : "host LIKE ? ESCAPE '\\'";
    const matchParam: SqlParam = isIp
      ? `${escapeLike(query.search)}%`
      : `%${escapeLike(query.search.toLowerCase())}%`;
    const matchedIds = (
      db
        .prepare(
          `SELECT DISTINCT user_id FROM samples
           WHERE bucket_ts >= ? AND bucket_ts < ? AND ${matchClause}
           LIMIT 2000`,
        )
        .all(from, to, matchParam) as { user_id: number }[]
    ).map((r) => n(r.user_id));

    for (const part of chunks(matchedIds, 200)) {
      const partRows = db
        .prepare(
          `${candidateSelect}
           WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${placeholders(part.length)})
           GROUP BY user_id
           ${candidateHaving}`,
        )
        .all(from, to, ...part) as unknown as CandidateRow[];
      candidates.push(...partRows);
    }
    candidates.sort((a, b) => n(b.tracker_conns) - n(a.tracker_conns) || n(b.conns) - n(a.conns));
    candidates = candidates.slice(0, 500);
  }

  const candidateIds = candidates.map((c) => c.user_id);
  const detailMap = new Map<number, DetailRow>();
  for (const part of chunks(candidateIds, 200)) {
    const rows = db
      .prepare(
        `SELECT user_id,
                COUNT(DISTINCT CASE WHEN tracker = 1 THEN tracker_domain END) AS tracker_domains,
                COUNT(DISTINCT CASE WHEN tracker = 1 AND category IN ('malware','phishing','fraud','scam','gambling') THEN tracker_domain END) AS high_risk_domains,
                COUNT(DISTINCT host) AS hosts
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${placeholders(part.length)})
         GROUP BY user_id`,
      )
      .all(from, to, ...part) as Record<string, unknown>[];
    for (const r of rows) {
      detailMap.set(n(r.user_id), {
        tracker_domains: n(r.tracker_domains),
        high_risk_domains: n(r.high_risk_domains),
        hosts: n(r.hosts),
      });
    }
  }

  // Recent 10-minute scan window: port/IP scan rules are evaluated on this
  // short window (within the selected range) to avoid flagging normal CDN
  // diversity across a full 24h/3d window.
  const scanFrom = Math.max(from, to - 10 * 60_000);
  const scanMap = new Map<number, { connections: number; distinctPorts: number; distinctIps: number }>();
  for (const part of chunks(candidateIds, 200)) {
    const rows = db
      .prepare(
        `SELECT user_id, COUNT(*) AS connections,
                COUNT(DISTINCT dest_port) AS distinct_ports,
                COUNT(DISTINCT dest_ip) AS distinct_ips
         FROM samples
         WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${placeholders(part.length)})
         GROUP BY user_id`,
      )
      .all(scanFrom, to, ...part) as Record<string, unknown>[];
    for (const r of rows) {
      scanMap.set(n(r.user_id), {
        connections: n(r.connections),
        distinctPorts: n(r.distinct_ports),
        distinctIps: n(r.distinct_ips),
      });
    }
  }

  const scored = candidates.map((c) => {
    const d = detailMap.get(c.user_id) ?? { tracker_domains: 0, high_risk_domains: 0, hosts: 0 };
    const scan = scanMap.get(c.user_id) ?? { connections: 0, distinctPorts: 0, distinctIps: 0 };
    const events = detectBehaviorEvents({
      connections: n(c.conns),
      up: n(c.up),
      down: n(c.down),
      distinctPorts: scan.distinctPorts,
      distinctIps: scan.distinctIps,
      scanConnections: scan.connections,
    });
    const risk = scoreRisk({
      connections: n(c.conns),
      trackerConnections: n(c.tracker_conns),
      trackerDomains: d.tracker_domains,
      distinctHosts: d.hosts,
      up: n(c.up),
      down: n(c.down),
      highRiskDomains: d.high_risk_domains,
      behaviorEvents: events.map((event) => event.category),
      categories: {
        malware: n(c.malware_conns),
        phishing: n(c.phishing_conns),
        fraud: n(c.fraud_conns),
        scam: n(c.scam_conns),
        gambling: n(c.gambling_conns),
      },
    });
    return { row: c, detail: d, risk, events };
  });
  const minScore = Math.max(1, query.minScore);
  const filtered = scored.filter((s) => s.risk.score >= minScore);
  filtered.sort(
    (a, b) =>
      b.risk.score - a.risk.score ||
      n(b.row.tracker_conns) - n(a.row.tracker_conns) ||
      n(b.row.conns) - n(a.row.conns),
  );
  const top = filtered.slice(0, query.limit);
  const topIds = top.map((t) => t.row.user_id);

  // ── Details for the visible page ─────────────────────────────────────────
  const ipMap = new Map<number, string[]>();
  const nodeMap = new Map<number, number[]>();
  const domainMap = new Map<number, AwarenessDomainDTO[]>();
  const categoryMap = new Map<number, Map<string, number>>();
  const recentRows = new Map<
    number,
    {
      bucket: number;
      conns: number;
      up: number;
      down: number;
      tracker: number;
      malware: number;
      phishing: number;
      fraud: number;
      scam: number;
      gambling: number;
      td: number;
      highRiskTd: number;
      hosts: number;
    }[]
  >();
  const recent10 = new Map<number, { tracker: number; domains: number }>();

  for (const part of chunks(topIds, 200)) {
    const ph = placeholders(part.length);

    const ipRows = db
      .prepare(
        `SELECT user_id, user_ip, node_id, COUNT(*) AS c
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${ph})
         GROUP BY user_id, user_ip, node_id ORDER BY user_id, c DESC`,
      )
      .all(from, to, ...part) as Record<string, unknown>[];
    for (const r of ipRows) {
      const uid = n(r.user_id);
      const ip = String(r.user_ip ?? "");
      if (ip && ipMap.get(uid)?.length !== 2 && !(ipMap.get(uid) ?? []).includes(ip)) {
        const list = ipMap.get(uid) ?? [];
        list.push(ip);
        ipMap.set(uid, list);
      }
      const nodes = nodeMap.get(uid) ?? [];
      const nodeId = n(r.node_id);
      if (nodes.length < 2 && !nodes.includes(nodeId)) {
        nodes.push(nodeId);
        nodeMap.set(uid, nodes);
      }
    }

    const domRows = db
      .prepare(
        `SELECT user_id, tracker_domain AS host, category, COUNT(*) AS conns, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down
         FROM samples
         WHERE bucket_ts >= ? AND bucket_ts < ? AND tracker = 1 AND user_id IN (${ph})
         GROUP BY user_id, tracker_domain, category ORDER BY user_id, conns DESC`,
      )
      .all(from, to, ...part) as Record<string, unknown>[];
    const seenDomains = new Map<number, Set<string>>();
    for (const r of domRows) {
      const uid = n(r.user_id);
      const cat = String(r.category);
      const cats = categoryMap.get(uid) ?? new Map<string, number>();
      cats.set(cat, (cats.get(cat) ?? 0) + n(r.conns));
      categoryMap.set(uid, cats);

      const matched = String(r.host);
      const seen = seenDomains.get(uid) ?? new Set<string>();
      if (seen.has(matched)) continue;
      seen.add(matched);
      seenDomains.set(uid, seen);
      const list = domainMap.get(uid) ?? [];
      if (list.length < 12) {
        list.push({
          host: matched,
          category: cat,
          tracker: true,
          connections: n(r.conns),
          up: n(r.up),
          down: n(r.down),
        });
        domainMap.set(uid, list);
      }
    }
  }

  // Rolling 10-minute peak over the last hour of the window.
  const recentFrom = Math.max(from, to - 60 * 60_000);
  for (const part of chunks(topIds, 200)) {
    const ph = placeholders(part.length);
    const rows = db
      .prepare(
        `SELECT user_id, bucket_ts, COUNT(*) AS conns, COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down,
                COALESCE(SUM(tracker),0) AS tracker,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'malware' THEN 1 ELSE 0 END),0) AS malware,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'phishing' THEN 1 ELSE 0 END),0) AS phishing,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'fraud' THEN 1 ELSE 0 END),0) AS fraud,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'scam' THEN 1 ELSE 0 END),0) AS scam,
                COALESCE(SUM(CASE WHEN tracker = 1 AND category = 'gambling' THEN 1 ELSE 0 END),0) AS gambling,
                COUNT(DISTINCT CASE WHEN tracker = 1 THEN tracker_domain END) AS td,
                COUNT(DISTINCT CASE WHEN tracker = 1 AND category IN ('malware','phishing','fraud','scam','gambling') THEN tracker_domain END) AS high_risk_td,
                COUNT(DISTINCT host) AS hosts
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${ph})
         GROUP BY user_id, bucket_ts ORDER BY user_id, bucket_ts`,
      )
      .all(recentFrom, to, ...part) as Record<string, unknown>[];
    for (const r of rows) {
      const uid = n(r.user_id);
      const list = recentRows.get(uid) ?? [];
      list.push({
        bucket: n(r.bucket_ts),
        conns: n(r.conns),
        up: n(r.up),
        down: n(r.down),
        tracker: n(r.tracker),
        malware: n(r.malware),
        phishing: n(r.phishing),
        fraud: n(r.fraud),
        scam: n(r.scam),
        gambling: n(r.gambling),
        td: n(r.td),
        highRiskTd: n(r.high_risk_td),
        hosts: n(r.hosts),
      });
      recentRows.set(uid, list);
    }
  }

  // Exact 10-minute tracker signals for the "priority" flag.
  const tenFrom = Math.max(from, to - 10 * 60_000);
  for (const part of chunks(topIds, 200)) {
    const ph = placeholders(part.length);
    const rows = db
      .prepare(
        `SELECT user_id, COALESCE(SUM(tracker),0) AS tracker,
                COUNT(DISTINCT CASE WHEN tracker = 1 THEN tracker_domain END) AS td
         FROM samples WHERE bucket_ts >= ? AND bucket_ts < ? AND user_id IN (${ph})
         GROUP BY user_id`,
      )
      .all(tenFrom, to, ...part) as Record<string, unknown>[];
    for (const r of rows) recent10.set(n(r.user_id), { tracker: n(r.tracker), domains: n(r.td) });
  }

  function peakScore(uid: number): number {
    const list = recentRows.get(uid) ?? [];
    if (list.length === 0) return 0;
    const byMinute = new Map(list.map((r) => [r.bucket, r]));
    const firstBucket = Math.floor(recentFrom / 60_000) * 60_000;
    const lastBucket = to - 60_000;
    const windowMs = 10 * 60_000;
    let best = 0;
    for (let start = firstBucket; start <= lastBucket; start += 60_000) {
      let conns = 0;
      let tracker = 0;
      let malware = 0;
      let phishing = 0;
      let fraud = 0;
      let scam = 0;
      let gambling = 0;
      let up = 0;
      let down = 0;
      let td = 0;
      let highRiskTd = 0;
      let hosts = 0;
      for (let m = start; m < start + windowMs && m <= lastBucket; m += 60_000) {
        const r = byMinute.get(m);
        if (!r) continue;
        conns += r.conns;
        tracker += r.tracker;
        malware += r.malware;
        phishing += r.phishing;
        fraud += r.fraud;
        scam += r.scam;
        gambling += r.gambling;
        up += r.up;
        down += r.down;
        td = Math.max(td, r.td);
        highRiskTd = Math.max(highRiskTd, r.highRiskTd);
        hosts = Math.max(hosts, r.hosts);
      }
      if (conns === 0) continue;
      const s = scoreRisk({
        connections: conns,
        trackerConnections: tracker,
        trackerDomains: td,
        distinctHosts: hosts,
        up,
        down,
        highRiskDomains: highRiskTd,
        categories: { malware, phishing, fraud, scam, gambling },
      }).score;
      if (s > best) best = s;
    }
    return best;
  }

  const users: AwarenessUserDTO[] = top.map((item, index) => {
    const uid = item.row.user_id;
    const domains = domainMap.get(uid) ?? [];
    const cats = [...(categoryMap.get(uid) ?? new Map<string, number>()).entries()]
      .map(([category, connections]) => ({ category, connections }))
      .sort((a, b) => b.connections - a.connections);
    const peak = peakScore(uid);
    const r10 = recent10.get(uid) ?? { tracker: 0, domains: 0 };
    const priority = r10.domains >= 3 || r10.tracker >= 50 || peak >= 80 || item.events.length > 0;
    return {
      rank: index + 1,
      userId: uid,
      userIps: ipMap.get(uid) ?? [],
      nodeIds: nodeMap.get(uid) ?? [],
      connections: n(item.row.conns),
      up: n(item.row.up),
      down: n(item.row.down),
      trackerConnections: n(item.row.tracker_conns),
      trackerShare: item.risk.trackerShare,
      trackerDomains: item.detail.tracker_domains,
      distinctHosts: item.detail.hosts,
      score: item.risk.score,
      level: item.risk.level,
      peakScore10m: peak,
      trackerDomains10m: r10.domains,
      trackerConnections10m: r10.tracker,
      priority,
      reasons: item.risk.reasons,
      breakdown: item.risk.breakdown,
      topDomain: domains[0]?.host ?? null,
      topDomains: domains,
      categories: cats,
      events: item.events,
    };
  });

  // ── Warnings ─────────────────────────────────────────────────────────────
  const collector = collectorStatus();
  if (!collector.enabled) {
    warnings.push("本地历史采集已关闭（COLLECTOR_ENABLED=0 或 SOGA_DB_DISABLED=1），页面仅显示已有历史数据");
  }
  if (samples === 0) {
    warnings.push("本地历史库在所选窗口内暂无采样数据：采集器每分钟尝试一次，面板访问日志后端恢复后会自动补齐最近窗口");
  }
  if (collector.lastError && now - collector.lastErrorAt < 15 * 60_000) {
    warnings.push(`最近一次采集失败（${formatShortDateTime(collector.lastErrorAt)}）：${collector.lastError}`);
  }
  if (spanRow.a != null && spanRow.a > from && samples > 0) {
    warnings.push(`本地历史自 ${formatShortDateTime(spanRow.a)} 起累积，所选 ${labelForRange(query.range)} 窗口的前段尚无数据`);
  }
  const coverage = expectedCycles > 0 ? Math.min(1, cyclesOk / expectedCycles) : 0;
  if (samples > 0 && coverage < 0.7 && (spanRow.a == null || spanRow.a <= from)) {
    warnings.push(`当前窗口采集覆盖 ${(coverage * 100).toFixed(1)}%（${cyclesOk} / ${expectedCycles} 分钟），部分时段无数据`);
  }

  return {
    generatedAt: now,
    range: query.range,
    from,
    to,
    coverage: {
      samples,
      cyclesOk,
      expectedCycles,
      coverage,
      firstBucket: spanRow.a,
      lastBucket: spanRow.b,
      exact:
        n(exactRow.minutes) > 0
          ? { minutes: n(exactRow.minutes), total: n(exactRow.total), up: n(exactRow.up), down: n(exactRow.down) }
          : null,
    },
    fleet: {
      sampledConnections: samples,
      sampledUp,
      sampledDown,
      trackerConnections,
      trackerShare: samples > 0 ? trackerConnections / samples : 0,
      users: n(fleetRow.users),
      trackerUsers: n(fleetRow.tracker_users),
      hosts: n(fleetRow.hosts),
      trackerDomains: n(fleetRow.tracker_domains),
    },
    trend,
    users,
    topDomains,
    collector,
    trackerList: { count: collector.trackerDomains },
    warnings,
  };
}
