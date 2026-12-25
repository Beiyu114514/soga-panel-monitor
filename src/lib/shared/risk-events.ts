/**
 * Heuristic high-risk behavior categories derived from sampled access logs.
 * This is intentionally explainable: every rule has a fixed threshold and is
 * based on the sampled window metrics only.
 */

export type BehaviorEventCategory = "bt_pt" | "mass_connections" | "port_scan" | "ip_scan";

export const HIGH_RISK_BEHAVIOR_CATEGORIES = [
  "bt_pt",
  "mass_connections",
  "port_scan",
  "ip_scan",
] as const satisfies readonly BehaviorEventCategory[];

export const BEHAVIOR_EVENT_LABEL: Record<BehaviorEventCategory, string> = {
  bt_pt: "BT/PT 高分",
  mass_connections: "大量连接",
  port_scan: "疑似端口扫描",
  ip_scan: "疑似 IP 扫描",
};

export const BEHAVIOR_EVENT_WEIGHT: Record<BehaviorEventCategory, number> = {
  bt_pt: 15,
  mass_connections: 10,
  port_scan: 20,
  ip_scan: 20,
};

export const BEHAVIOR_EVENT_SCORE_CAP = 40;

export const BEHAVIOR_THRESHOLDS = {
  /** sampled connections in the selected window */
  massConnections: 100,
  /** distinct destination ports / connections for a port scan */
  portScanPorts: 12,
  portScanConnections: 12,
  /** distinct destination IPs / connections for an IP scan */
  ipScanIps: 25,
  ipScanConnections: 25,
  /** BT/PT heuristic score threshold and minimum upload volume */
  btPtScore: 70,
  btPtMinUpBytes: 10 * 1024 * 1024,
  btPtMinUpShare: 0.35,
  btPtMinConnections: 10,
} as const;

export type BehaviorMetrics = {
  connections: number;
  up: number;
  down: number;
  distinctPorts: number;
  distinctIps: number;
  /** connections inside the recent scan window; defaults to connections */
  scanConnections?: number;
};

export type BehaviorEvent = {
  category: BehaviorEventCategory;
  label: string;
  score: number;
  detail: string;
};

function safe(n: unknown): number {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** 0-100 heuristic for peer-to-peer / private-tracker style traffic. */
export function btPtScore(metrics: Partial<BehaviorMetrics>): number {
  const conns = safe(metrics.connections);
  const up = safe(metrics.up);
  const down = safe(metrics.down);
  const total = up + down;
  if (conns <= 0 || total <= 0) return 0;
  const upShare = up / total;
  const connPart = Math.min(40, Math.log10(1 + conns) * 15);
  const sharePart = upShare >= 0.5 ? 40 : upShare >= 0.35 ? 25 : upShare >= 0.2 ? 10 : 0;
  const upVolumePart = up >= 100 * 1024 * 1024 ? 20 : up >= 10 * 1024 * 1024 ? 10 : 0;
  return Math.min(100, Math.round(connPart + sharePart + upVolumePart));
}

export function detectBehaviorEvents(metrics: Partial<BehaviorMetrics>): BehaviorEvent[] {
  const connections = safe(metrics.connections);
  const up = safe(metrics.up);
  const down = safe(metrics.down);
  const distinctPorts = safe(metrics.distinctPorts);
  const distinctIps = safe(metrics.distinctIps);
  const scanConnections = metrics.scanConnections == null ? connections : safe(metrics.scanConnections);
  const events: BehaviorEvent[] = [];

  const btScore = btPtScore({ connections, up, down });
  const totalBytes = up + down;
  const upShare = totalBytes > 0 ? up / totalBytes : 0;
  if (
    btScore >= BEHAVIOR_THRESHOLDS.btPtScore &&
    connections >= BEHAVIOR_THRESHOLDS.btPtMinConnections &&
    up >= BEHAVIOR_THRESHOLDS.btPtMinUpBytes &&
    upShare >= BEHAVIOR_THRESHOLDS.btPtMinUpShare
  ) {
    const share = upShare * 100;
    events.push({
      category: "bt_pt",
      label: BEHAVIOR_EVENT_LABEL.bt_pt,
      score: BEHAVIOR_EVENT_WEIGHT.bt_pt,
      detail: `BT/PT 评分 ${btScore}（采样 ${connections} 次，上行占比 ${share.toFixed(1)}%）`,
    });
  }
  if (connections >= BEHAVIOR_THRESHOLDS.massConnections) {
    events.push({
      category: "mass_connections",
      label: BEHAVIOR_EVENT_LABEL.mass_connections,
      score: BEHAVIOR_EVENT_WEIGHT.mass_connections,
      detail: `窗口内采样连接 ${connections} 次（阈值 ${BEHAVIOR_THRESHOLDS.massConnections}）`,
    });
  }
  if (distinctPorts >= BEHAVIOR_THRESHOLDS.portScanPorts && scanConnections >= BEHAVIOR_THRESHOLDS.portScanConnections) {
    events.push({
      category: "port_scan",
      label: BEHAVIOR_EVENT_LABEL.port_scan,
      score: BEHAVIOR_EVENT_WEIGHT.port_scan,
      detail: `近 10 分钟采样 ${scanConnections} 次连接命中 ${distinctPorts} 个不同目标端口`,
    });
  }
  if (distinctIps >= BEHAVIOR_THRESHOLDS.ipScanIps && scanConnections >= BEHAVIOR_THRESHOLDS.ipScanConnections) {
    events.push({
      category: "ip_scan",
      label: BEHAVIOR_EVENT_LABEL.ip_scan,
      score: BEHAVIOR_EVENT_WEIGHT.ip_scan,
      detail: `近 10 分钟采样 ${scanConnections} 次连接命中 ${distinctIps} 个不同目标 IP`,
    });
  }
  return events;
}

export function behaviorEventScore(events: readonly BehaviorEventCategory[]): number {
  const unique = new Set(events);
  let total = 0;
  for (const category of HIGH_RISK_BEHAVIOR_CATEGORIES) {
    if (unique.has(category)) total += BEHAVIOR_EVENT_WEIGHT[category];
  }
  return Math.min(BEHAVIOR_EVENT_SCORE_CAP, total);
}
