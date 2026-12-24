import { formatAgo, formatDateTime, formatPercent, percentOf } from "@/lib/shared/format";
import type { NodeDTO } from "@/lib/shared/dto";

export type Thresholds = {
  cpuWarn: number;
  cpuCrit: number;
  memWarn: number;
  memCrit: number;
  diskWarn: number;
  diskCrit: number;
};

export const DEFAULT_THRESHOLDS: Thresholds = {
  cpuWarn: 80,
  cpuCrit: 90,
  memWarn: 85,
  memCrit: 92,
  diskWarn: 85,
  diskCrit: 92,
};

export type IssueSeverity = "critical" | "warning" | "info";

export type Issue = {
  id: string;
  kind: string;
  severity: IssueSeverity;
  nodeId: number | null;
  nodeName: string;
  title: string;
  detail: string;
  href?: string;
};

export type FleetSummary = {
  nodeTotal: number;
  nodesOnline: number;
  nodesOffline: number;
  nodesStale: number;
  instancesTotal: number;
  instancesRunning: number;
  instancesAbnormal: number;
  instancesStopped: number;
  instancesUnknown: number;
  upBps: number;
  downBps: number;
  tcp: number;
  udp: number;
  memUsed: number;
  memTotal: number;
  diskUsed: number;
  diskTotal: number;
  cpuAvg: number | null;
  errors: number;
};

export function computeFleetSummary(nodes: NodeDTO[]): FleetSummary {
  const s: FleetSummary = {
    nodeTotal: nodes.length,
    nodesOnline: 0,
    nodesOffline: 0,
    nodesStale: 0,
    instancesTotal: 0,
    instancesRunning: 0,
    instancesAbnormal: 0,
    instancesStopped: 0,
    instancesUnknown: 0,
    upBps: 0,
    downBps: 0,
    tcp: 0,
    udp: 0,
    memUsed: 0,
    memTotal: 0,
    diskUsed: 0,
    diskTotal: 0,
    cpuAvg: null,
    errors: 0,
  };
  let cpuSum = 0;
  let cpuCount = 0;
  for (const n of nodes) {
    if (n.online) s.nodesOnline++;
    else s.nodesOffline++;
    if (n.stale) s.nodesStale++;
    if (n.errorMsg) s.errors++;
    for (const i of n.instances) {
      s.instancesTotal++;
      if (i.status === "running") s.instancesRunning++;
      else if (i.status === "abnormal") s.instancesAbnormal++;
      else if (i.status === "stopped") s.instancesStopped++;
      else s.instancesUnknown++;
    }
    if (n.online) {
      s.upBps += n.upBps || 0;
      s.downBps += n.downBps || 0;
      s.tcp += n.tcp || 0;
      s.udp += n.udp || 0;
      s.memUsed += n.memUsed ?? 0;
      s.memTotal += n.memTotal ?? 0;
      s.diskUsed += n.diskUsed ?? 0;
      s.diskTotal += n.diskTotal ?? 0;
      if (n.cpu != null) {
        cpuSum += n.cpu;
        cpuCount++;
      }
    }
  }
  s.cpuAvg = cpuCount ? cpuSum / cpuCount : null;
  return s;
}

export function computeNodeIssues(node: NodeDTO, t: Thresholds, panelVersion: string, now = Date.now()): Issue[] {
  const issues: Issue[] = [];
  const href = `/nodes/${node.id}`;
  const base = { nodeId: node.id, nodeName: node.name, href };
  const id = (k: string) => `${node.id}:${k}`;

  if (!node.online) {
    issues.push({
      ...base,
      id: id("offline"),
      kind: "offline",
      severity: "critical",
      title: `${node.name} 失联`,
      detail: node.lastSeenAt ? `最后上报于 ${formatDateTime(node.lastSeenAt)}（${formatAgo(node.lastSeenAt, now)}）` : "面板没有该节点的上报记录",
    });
    return issues;
  }

  if (node.stale) {
    issues.push({
      ...base,
      id: id("stale"),
      kind: "stale",
      severity: "warning",
      title: `${node.name} 上报延迟`,
      detail: node.reportAt ? `最后上报于 ${formatAgo(node.reportAt, now)}，超过 3× 上报周期（${node.checkInterval}s）` : "面板暂未收到该节点的状态上报",
    });
  }
  if (node.errorMsg) {
    issues.push({
      ...base,
      id: id("error"),
      kind: "error",
      severity: "warning",
      title: `${node.name} 客户端上报错误`,
      detail: node.errorMsg,
    });
  }
  if (node.overLimit) {
    issues.push({
      ...base,
      id: id("over_limit"),
      kind: "over_limit",
      severity: "warning",
      title: `${node.name} 超出授权数量`,
      detail: "面板已停止向该节点下发实例",
    });
  }

  for (const inst of node.instances) {
    if (inst.status === "abnormal") {
      issues.push({
        id: id(`inst-${inst.id}`),
        kind: "instance",
        severity: "critical",
        nodeId: node.id,
        nodeName: node.name,
        href,
        title: `${node.name} / ${inst.name} 实例异常`,
        detail: "soga 实例反复重启或刚从崩溃中拉起",
      });
    } else if (inst.status === "stopped") {
      issues.push({
        id: id(`inst-${inst.id}`),
        kind: "instance",
        severity: "warning",
        nodeId: node.id,
        nodeName: node.name,
        href,
        title: `${node.name} / ${inst.name} 实例已停止`,
        detail: inst.guard ? "已开启进程守护，客户端应自动拉起" : "未开启进程守护",
      });
    }
  }

  if (node.cpu != null) {
    if (node.cpu >= t.cpuCrit) {
      issues.push({ ...base, id: id("cpu"), kind: "cpu", severity: "critical", title: `${node.name} CPU 过高`, detail: `当前 ${formatPercent(node.cpu)}，阈值 ${t.cpuCrit}%` });
    } else if (node.cpu >= t.cpuWarn) {
      issues.push({ ...base, id: id("cpu"), kind: "cpu", severity: "warning", title: `${node.name} CPU 偏高`, detail: `当前 ${formatPercent(node.cpu)}，阈值 ${t.cpuWarn}%` });
    }
  }

  const memPct = percentOf(node.memUsed, node.memTotal);
  if (memPct != null) {
    if (memPct >= t.memCrit) {
      issues.push({ ...base, id: id("mem"), kind: "mem", severity: "critical", title: `${node.name} 内存过高`, detail: `已用 ${formatPercent(memPct)}，阈值 ${t.memCrit}%` });
    } else if (memPct >= t.memWarn) {
      issues.push({ ...base, id: id("mem"), kind: "mem", severity: "warning", title: `${node.name} 内存偏高`, detail: `已用 ${formatPercent(memPct)}，阈值 ${t.memWarn}%` });
    }
  }

  const diskPct = percentOf(node.diskUsed, node.diskTotal);
  if (diskPct != null) {
    if (diskPct >= t.diskCrit) {
      issues.push({ ...base, id: id("disk"), kind: "disk", severity: "critical", title: `${node.name} 磁盘过高`, detail: `已用 ${formatPercent(diskPct)}，阈值 ${t.diskCrit}%` });
    } else if (diskPct >= t.diskWarn) {
      issues.push({ ...base, id: id("disk"), kind: "disk", severity: "warning", title: `${node.name} 磁盘偏高`, detail: `已用 ${formatPercent(diskPct)}，阈值 ${t.diskWarn}%` });
    }
  }

  if (node.clientVersion && panelVersion && node.clientVersion !== panelVersion) {
    issues.push({
      ...base,
      id: id("version"),
      kind: "version",
      severity: "info",
      title: `${node.name} 客户端版本不一致`,
      detail: `节点 ${node.clientVersion}，面板 ${panelVersion}`,
    });
  }

  return issues;
}

export function computeFleetIssues(nodes: NodeDTO[], t: Thresholds, panelVersion: string, now = Date.now()): Issue[] {
  const order: Record<IssueSeverity, number> = { critical: 0, warning: 1, info: 2 };
  const all: Issue[] = [];
  for (const n of nodes) all.push(...computeNodeIssues(n, t, panelVersion, now));
  all.sort((a, b) => order[a.severity] - order[b.severity] || a.nodeId! - b.nodeId!);
  return all;
}

export const SEVERITY_LABEL: Record<IssueSeverity, string> = {
  critical: "严重",
  warning: "警告",
  info: "提示",
};

export type ThresholdKey = keyof Thresholds;

export function parseThresholds(raw: unknown): Thresholds {
  const t = { ...DEFAULT_THRESHOLDS };
  if (!raw || typeof raw !== "object") return t;
  const obj = raw as Record<string, unknown>;
  for (const k of Object.keys(t) as ThresholdKey[]) {
    const v = obj[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 100) t[k] = v;
  }
  return t;
}

/** Normalises thresholds so warn < crit. */
export function normalizeThresholds(t: Thresholds): Thresholds {
  const out = { ...t };
  if (out.cpuWarn >= out.cpuCrit) out.cpuWarn = Math.max(1, out.cpuCrit - 1);
  if (out.memWarn >= out.memCrit) out.memWarn = Math.max(1, out.memCrit - 1);
  if (out.diskWarn >= out.diskCrit) out.diskWarn = Math.max(1, out.diskCrit - 1);
  return out;
}
