/**
 * Pure risk scoring and tracker-domain helpers shared by server and UI.
 * The model is intentionally simple, explainable and bounded to 0-100.
 */

import {
  BEHAVIOR_EVENT_LABEL,
  behaviorEventScore,
  type BehaviorEventCategory,
} from "@/lib/shared/risk-events";

export type TrackerCategory =
  | "ads"
  | "analytics"
  | "attribution"
  | "telemetry"
  | "blocklist"
  | "malware"
  | "phishing"
  | "fraud"
  | "scam"
  | "gambling"
  | "card3ds"
  | "suspected"
  | "other";

export const TRACKER_CATEGORY_LABEL: Record<TrackerCategory, string> = {
  ads: "广告",
  analytics: "统计分析",
  attribution: "归因",
  telemetry: "遥测/崩溃",
  blocklist: "公开域名库",
  malware: "恶意软件",
  phishing: "钓鱼",
  fraud: "金融诈骗",
  scam: "诈骗",
  gambling: "赌博",
  card3ds: "卡组织/3DS",
  suspected: "疑似追踪",
  other: "其他",
};

/** Categories that trigger the high-risk category signal in scoring. */
export const HIGH_RISK_TRACKER_CATEGORIES = ["malware", "phishing", "fraud", "scam", "gambling"] as const;

export function isHighRiskCategory(c: string): boolean {
  return (HIGH_RISK_TRACKER_CATEGORIES as readonly string[]).includes(c);
}

export function isTrackerCategory(c: string): boolean {
  return c !== "other" && c in TRACKER_CATEGORY_LABEL;
}

export type RiskLevel = "critical" | "high" | "medium" | "low" | "normal";

export function riskLevel(score: number): RiskLevel {
  if (score >= 80) return "critical";
  if (score >= 55) return "high";
  if (score >= 30) return "medium";
  if (score > 0) return "low";
  return "normal";
}

export const RISK_LEVEL_LABEL: Record<RiskLevel, string> = {
  critical: "严重",
  high: "高风险",
  medium: "中风险",
  low: "低风险",
  normal: "正常",
};

export type RiskInput = {
  /** sampled connections in the window */
  connections: number;
  /** sampled connections whose host matched the tracker/block list */
  trackerConnections: number;
  /** distinct tracker domains matched (sampled) */
  trackerDomains: number;
  /** distinct hosts contacted (sampled) */
  distinctHosts: number;
  up: number;
  down: number;
  /** tracker connections grouped by category (optional) */
  categories?: Partial<Record<TrackerCategory, number>>;
  /** distinct high-risk (malware/phishing/fraud/scam/gambling) domains (optional; defaults to trackerDomains when high-risk hits exist) */
  highRiskDomains?: number;
  /** detected behavior categories (bt_pt / mass_connections / port_scan / ip_scan) */
  behaviorEvents?: BehaviorEventCategory[];
};

export type RiskBreakdownItem = {
  key: string;
  label: string;
  score: number;
  max: number;
  detail: string;
};

export type RiskReason = {
  code: "tracker" | "category" | "behavior" | "volume" | "hosts" | "upload";
  label: string;
  detail: string;
  weight: number;
  tone: "bad" | "warn" | "info";
};

export type RiskResult = {
  score: number;
  level: RiskLevel;
  trackerShare: number;
  breakdown: RiskBreakdownItem[];
  reasons: RiskReason[];
};

function safe(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Fast numeric-only score for hot sliding-window loops (matches scoreRisk().score exactly). */
export function scoreRiskValue(input: RiskInput): number {
  const conns = safe(input.connections);
  const trackerConns = safe(input.trackerConnections);
  const trackerDomains = safe(input.trackerDomains);
  const hosts = safe(input.distinctHosts);
  const up = safe(input.up);
  const down = safe(input.down);

  let highRiskCategoryConns = 0;
  if (input.categories) {
    for (const category of HIGH_RISK_TRACKER_CATEGORIES) {
      highRiskCategoryConns += safe(input.categories[category] ?? 0);
    }
  }
  const baselineConns = Math.max(0, trackerConns - highRiskCategoryConns);
  const highRiskShare = conns > 0 ? Math.min(1, highRiskCategoryConns / conns) : 0;
  const highRiskDomains = Math.min(
    trackerDomains,
    safe(input.highRiskDomains ?? (highRiskCategoryConns > 0 ? trackerDomains : 0)),
  );
  const baselineDomains = Math.max(0, trackerDomains - highRiskDomains);
  const behaviorEvents = input.behaviorEvents?.length ? [...new Set(input.behaviorEvents)] : [];
  const behaviorScore = behaviorEvents.length ? behaviorEventScore(behaviorEvents) : 0;

  const categoryScore = highRiskCategoryConns > 0 ? 5 : 0;
  const hasSignal = trackerConns > 0 || categoryScore > 0 || behaviorEvents.length > 0;

  const highRiskVolume =
    highRiskCategoryConns > 0 ? Math.min(35, 8 + 12 * Math.log10(1 + highRiskCategoryConns)) : 0;
  const highRiskDiversity = Math.min(20, highRiskDomains * 5);
  const highRiskShareScore = Math.round(highRiskShare * 20);
  const baselineVolume =
    baselineConns > 0 ? Math.min(7, 2 + 3 * Math.log10(1 + baselineConns)) : 0;
  const baselineDiversity = Math.min(3, baselineDomains);
  const connectionVolume = hasSignal ? Math.min(5, Math.log10(1 + conns) * 1.25) : 0;
  const hostDiversity = hasSignal ? Math.min(3, hosts / 10) : 0;
  const upload = hasSignal && up > 1_048_576 && down > 0 && up > down ? 2 : 0;

  const rawTotal =
    Math.round(highRiskVolume) +
    Math.round(highRiskDiversity) +
    highRiskShareScore +
    categoryScore +
    Math.round(baselineVolume) +
    baselineDiversity +
    Math.round(connectionVolume * 10) / 10 +
    Math.round(hostDiversity * 10) / 10 +
    upload +
    behaviorScore;

  return Math.max(0, Math.min(100, Math.round(rawTotal)));
}

export function scoreRisk(input: RiskInput): RiskResult {
  const conns = safe(input.connections);
  const trackerConns = safe(input.trackerConnections);
  const trackerDomains = safe(input.trackerDomains);
  const hosts = safe(input.distinctHosts);
  const up = safe(input.up);
  const down = safe(input.down);
  const trackerShare = conns > 0 ? Math.min(1, trackerConns / conns) : 0;

  const highRiskCategoryConns = HIGH_RISK_TRACKER_CATEGORIES.reduce(
    (sum, category) => sum + safe(input.categories?.[category] ?? 0),
    0,
  );
  const baselineConns = Math.max(0, trackerConns - highRiskCategoryConns);
  const baselineShare = conns > 0 ? Math.min(1, baselineConns / conns) : 0;
  const highRiskShare = conns > 0 ? Math.min(1, highRiskCategoryConns / conns) : 0;
  const highRiskDomains = Math.min(
    trackerDomains,
    safe(input.highRiskDomains ?? (highRiskCategoryConns > 0 ? trackerDomains : 0)),
  );
  const baselineDomains = Math.max(0, trackerDomains - highRiskDomains);
  const behaviorEvents = [...new Set(input.behaviorEvents ?? [])];
  const behaviorScore = behaviorEventScore(behaviorEvents);

  const categoryScore = highRiskCategoryConns > 0 ? 5 : 0;
  // Non-tracker signals only amplify an existing tracker signal: a busy user
  // with no tracker hits is not "risky" in this model.
  const hasSignal = trackerConns > 0 || categoryScore > 0 || behaviorEvents.length > 0;

  // High-risk categories (malware / phishing / fraud / scam / gambling) dominate the
  // score. Generic public blocklist/ads/tracker hits are deliberately capped
  // low so high-volume ad tracking cannot drown out fraud or malware signals.
  const highRiskVolume =
    highRiskCategoryConns > 0 ? Math.min(35, 8 + 12 * Math.log10(1 + highRiskCategoryConns)) : 0;
  const highRiskDiversity = Math.min(20, highRiskDomains * 5);
  const highRiskShareScore = Math.round(highRiskShare * 20);
  const baselineVolume =
    baselineConns > 0 ? Math.min(7, 2 + 3 * Math.log10(1 + baselineConns)) : 0;
  const baselineDiversity = Math.min(3, baselineDomains);
  const connectionVolume = hasSignal ? Math.min(5, Math.log10(1 + conns) * 1.25) : 0;
  const hostDiversity = hasSignal ? Math.min(3, hosts / 10) : 0;
  const upload = hasSignal && up > 1_048_576 && down > 0 && up > down ? 2 : 0;

  const breakdown: RiskBreakdownItem[] = [
    {
      key: "highRiskVolume",
      label: "高风险连接量",
      score: Math.round(highRiskVolume),
      max: 35,
      detail:
        highRiskCategoryConns > 0
          ? `采样 ${highRiskCategoryConns.toLocaleString("en-US")} 次恶意/钓鱼/诈骗/赌博命中`
          : "未命中高风险类别",
    },
    {
      key: "highRiskDiversity",
      label: "高风险域名数",
      score: Math.round(highRiskDiversity),
      max: 20,
      detail: `${highRiskDomains.toLocaleString("en-US")} 个不同高风险域名`,
    },
    {
      key: "highRiskShare",
      label: "高风险占比",
      score: highRiskShareScore,
      max: 20,
      detail:
        conns > 0
          ? `${(highRiskShare * 100).toFixed(1)}% 的采样连接命中高风险类别`
          : "无采样连接",
    },
    {
      key: "category",
      label: "高风险类别",
      score: categoryScore,
      max: 5,
      detail:
        highRiskCategoryConns > 0
          ? `恶意/钓鱼/诈骗/赌博域名命中 ${highRiskCategoryConns} 次`
          : "未命中恶意/钓鱼/诈骗/赌博类别",
    },
    {
      key: "blocklistVolume",
      label: "公开库连接量",
      score: Math.round(baselineVolume),
      max: 7,
      detail:
        baselineConns > 0
          ? `采样 ${baselineConns.toLocaleString("en-US")} 次非高风险公开库命中`
          : "未命中非高风险公开库",
    },
    {
      key: "blocklistDiversity",
      label: "公开库域名数",
      score: baselineDiversity,
      max: 3,
      detail: `${baselineDomains.toLocaleString("en-US")} 个不同非高风险域名`,
    },
    {
      key: "connectionVolume",
      label: "连接量",
      score: Math.round(connectionVolume * 10) / 10,
      max: 5,
      detail: `采样 ${conns.toLocaleString("en-US")} 次连接`,
    },
    {
      key: "hostDiversity",
      label: "域名分散度",
      score: Math.round(hostDiversity * 10) / 10,
      max: 3,
      detail: `${hosts.toLocaleString("en-US")} 个不同主机`,
    },
    {
      key: "upload",
      label: "上行占比",
      score: upload,
      max: 2,
      detail: upload > 0 ? "上行字节超过下行且大于 1 MiB" : "未见明显上行异常",
    },
    {
      key: "behavior",
      label: "行为高风险",
      score: behaviorScore,
      max: 40,
      detail:
        behaviorEvents.length > 0
          ? `命中 ${behaviorEvents.length} 类：${behaviorEvents.map((c) => BEHAVIOR_EVENT_LABEL[c]).join("、")}`
          : "未见明显异常行为",
    },
  ];

  const rawTotal = breakdown.reduce((sum, b) => sum + b.score, 0);
  const score = Math.max(0, Math.min(100, Math.round(rawTotal)));

  const reasons: RiskReason[] = [];
  if (behaviorEvents.length > 0) {
    reasons.push({
      code: "behavior",
      label: "高风险行为",
      detail: `命中行为类别：${behaviorEvents.map((c) => BEHAVIOR_EVENT_LABEL[c]).join("、")}`,
      weight: behaviorScore,
      tone: "bad",
    });
  }
  if (highRiskCategoryConns > 0) {
    const w = Math.round(highRiskVolume + highRiskDiversity + highRiskShareScore + categoryScore);
    reasons.push({
      code: "category",
      label: "恶意/钓鱼/诈骗/赌博类别",
      detail: `高风险类别命中 ${highRiskCategoryConns} 次 · ${highRiskDomains} 个域名 · 占比 ${(highRiskShare * 100).toFixed(1)}%，建议优先核查`,
      weight: w,
      tone: "bad",
    });
  }
  if (baselineConns > 0) {
    const w = Math.round(baselineVolume + baselineDiversity);
    reasons.push({
      code: "tracker",
      label: "广告/追踪域名",
      detail: `命中非高风险公开库域名 ${baselineDomains} 个 · 采样连接 ${baselineConns} 次 · 占比 ${(baselineShare * 100).toFixed(1)}%`,
      weight: w,
      tone: "warn",
    });
  }
  if (conns >= 20 && connectionVolume > 0) {
    reasons.push({
      code: "volume",
      label: "高频连接",
      detail: `窗口内采样 ${conns.toLocaleString("en-US")} 次连接`,
      weight: Math.round(connectionVolume),
      tone: "warn",
    });
  }
  if (hosts >= 10 && hostDiversity > 0) {
    reasons.push({
      code: "hosts",
      label: "域名分散",
      detail: `窗口内访问 ${hosts.toLocaleString("en-US")} 个不同主机`,
      weight: Math.round(hostDiversity),
      tone: "info",
    });
  }
  if (upload > 0) {
    reasons.push({
      code: "upload",
      label: "上行异常",
      detail: "上行字节大于下行且超过 1 MiB",
      weight: upload,
      tone: "warn",
    });
  }

  return { score, level: riskLevel(score), trackerShare, breakdown, reasons };
}

export type RiskPriority = {
  /** "多 Tracker · 优先核查" when several tracker signals pile up in the recent 10 minutes */
  manyTrackers: boolean;
  /** top tracker domain matched in the window */
  topTrackerDomain: string | null;
};

export function riskPriority(input: {
  trackerDomains: number;
  trackerConnections: number;
  peakScore10m: number;
}): RiskPriority {
  return {
    manyTrackers: input.trackerDomains >= 3 || input.trackerConnections >= 50 || input.peakScore10m >= 80,
    topTrackerDomain: null,
  };
}

// ── Domain list parsing / normalisation ─────────────────────────────────────

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

export function normalizeDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

export function isValidDomain(d: string): boolean {
  return d.length <= 253 && DOMAIN_RE.test(d);
}

export type ParsedDomain = { domain: string; category?: TrackerCategory };

/** Parse a domain list file: one domain per line, optional `,category`, hosts-file lines allowed. */
export function parseDomainList(text: string): ParsedDomain[] {
  const seen = new Set<string>();
  const out: ParsedDomain[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    line = line.replace(/^(?:0\.0\.0\.0|127\.0\.0\.1|::)\s+/, "");
    const [hostPart, catPart] = line.split(/[,\s]+/);
    const domain = normalizeDomain(hostPart ?? "");
    if (!isValidDomain(domain) || seen.has(domain)) continue;
    seen.add(domain);
    const cat = catPart?.trim().toLowerCase();
    const category =
      cat && cat in TRACKER_CATEGORY_LABEL && cat !== "other" ? (cat as TrackerCategory) : undefined;
    out.push({ domain, category });
  }
  return out;
}

/** All parent suffixes of a host, from the full host up to the 2-label domain. */
export function domainSuffixes(host: string): string[] {
  const h = normalizeDomain(host);
  if (!h) return [];
  const parts = h.split(".");
  if (parts.length < 2) return [h];
  const out: string[] = [];
  for (let i = 0; i <= parts.length - 2; i++) out.push(parts.slice(i).join("."));
  return out;
}
