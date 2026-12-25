import type { AccessRow, NodeGroup, Stack } from "@/lib/soga/types";
import type { RedactedLine } from "@/lib/shared/soga-config";
import type { RiskLevel, RiskReason } from "@/lib/shared/risk";
import type { BehaviorEventCategory } from "@/lib/shared/risk-events";

export type RangeKey = "1h" | "6h" | "24h" | "7d";
export type AccessRangeKey = "15m" | "1h" | "6h" | "24h" | "3d";
export type AwarenessRangeKey = "1h" | "6h" | "24h" | "3d";
export type AccessSortKey = "start_time" | "end_time" | "duration" | "up" | "down" | "traffic";
export type HostMode = "contains" | "exact" | "suffix";

export const RANGE_MS: Record<RangeKey, number> = {
  "1h": 3_600_000,
  "6h": 6 * 3_600_000,
  "24h": 24 * 3_600_000,
  "7d": 7 * 24 * 3_600_000,
};

export const ACCESS_RANGE_MS: Record<AccessRangeKey, number> = {
  "15m": 900_000,
  "1h": 3_600_000,
  "6h": 6 * 3_600_000,
  "24h": 24 * 3_600_000,
  "3d": 72 * 3_600_000,
};

export const AWARENESS_RANGE_MS: Record<AwarenessRangeKey, number> = {
  "1h": 3_600_000,
  "6h": 6 * 3_600_000,
  "24h": 24 * 3_600_000,
  "3d": 72 * 3_600_000,
};

export type InstanceDTO = {
  id: number;
  name: string;
  status: "running" | "abnormal" | "stopped" | "unknown";
  version: string;
  cpu: number | null;
  mem: number | null;
  tcp: number;
  udp: number;
  upBps: number;
  downBps: number;
  sentTotal: number;
  recvTotal: number;
  sogaNodeIds: number[];
  confIds: number[];
  guard: boolean;
  autoUpdate: boolean;
  confVersion: number;
};

export type NodeDTO = {
  id: number;
  name: string;
  remark: string;
  groups: { id: number; name: string }[];
  online: boolean;
  stale: boolean;
  reportAt: number | null;
  lastSeenAt: number;
  checkInterval: number;
  clientVersion: string;
  overLimit: boolean;
  errorMsg: string;
  cpu: number | null;
  memUsed: number | null;
  memTotal: number | null;
  swapUsed: number | null;
  swapTotal: number | null;
  diskUsed: number | null;
  diskTotal: number | null;
  loads: number[];
  uptime: number | null;
  tcp: number;
  udp: number;
  upBps: number;
  downBps: number;
  sentTotal: number;
  recvTotal: number;
  instances: InstanceDTO[];
  sogaNodeIds: number[];
};

export type PanelHostDTO = {
  name: string;
  version: string;
  cpu: number;
  memUsed: number;
  memTotal: number;
  diskUsed: number;
  diskTotal: number;
  uptime: number;
  upBps: number;
  downBps: number;
  tcp: number;
  udp: number;
  load1: number;
  reportAt: number;
};

export type TrendBucket = {
  ts: number;
  up: number;
  down: number;
  cpu: number | null;
  tcp: number | null;
  reporting: number;
};

export type NodeRankDTO = {
  nodeId: number;
  name: string;
  upBytes: number;
  downBytes: number;
  upBps: number;
  downBps: number;
};

export type FleetTrendDTO = {
  range: RangeKey;
  levelSec: number;
  from: number;
  to: number;
  points: TrendBucket[];
  rank: NodeRankDTO[];
  nodesReporting: number;
  fetchedAt: number;
  stale: boolean;
  warnings: string[];
};

export type AccessHourDTO = {
  total: number;
  up: number;
  down: number;
  from: number;
  to: number;
  at: number;
  stale: boolean;
};

export type FleetStatusNodeDTO = {
  id: number;
  name: string;
  online: boolean;
};

export type FleetStatusDTO = {
  generatedAt: number;
  panelTime: number;
  panelVersion: string;
  nodesOnline: number;
  nodesTotal: number;
  nodes: FleetStatusNodeDTO[];
  stale: boolean;
};

export type NodesListDTO = {
  generatedAt: number;
  panelTime: number;
  panelVersion: string;
  nodes: NodeDTO[];
  warnings: string[];
};

export type OverviewDTO = {
  generatedAt: number;
  panelTime: number;
  panelVersion: string;
  panelHost: PanelHostDTO | null;
  nodes: NodeDTO[];
  trend: FleetTrendDTO;
  accessHour: AccessHourDTO | null;
  warnings: string[];
};

export type MetricPointDTO = {
  ts: number;
  cpu: number;
  memUsed: number;
  memTotal: number;
  swapUsed: number;
  swapTotal: number;
  diskUsed: number;
  diskTotal: number;
  load1: number;
  tcp: number;
  udp: number;
  upBps: number;
  downBps: number;
  sent: number;
  recv: number;
};

export type NodeDetailDTO = {
  generatedAt: number;
  panelTime: number;
  panelVersion: string;
  node: NodeDTO;
  metrics: { range: RangeKey; levelSec: number; points: MetricPointDTO[] };
  accessHour: AccessHourDTO | null;
  confs: { id: number; name: string }[];
  warnings: string[];
};

export type AccessQueryDTO = {
  range: AccessRangeKey;
  from: number;
  to: number;
  nodeId: number | null;
  host: string;
  hostMode: HostMode;
  network: "" | "tcp" | "udp";
  port: number | null;
  userId: number | null;
  ipPrefix: string;
  minDown: number | null;
  sort: AccessSortKey;
  desc: boolean;
  page: number;
  pageSize: number;
};

export type AccessRowDTO = AccessRow & {
  sogaNodeId: number;
  nodeName: string | null;
  nodeInstance: string | null;
  durationMs: number;
  totalBytes: number;
};

export type AccessSampleHost = {
  host: string;
  connections: number;
  up: number;
  down: number;
};

export type AccessSampleNode = {
  sogaNodeId: number;
  nodeName: string | null;
  connections: number;
  up: number;
  down: number;
};

export type AccessResponseDTO = {
  query: AccessQueryDTO;
  summary: { total: number; up: number; down: number };
  /** summary 是否来自采样（SQLite 历史模式下的筛选条件） */
  summaryApprox?: boolean;
  /** 数据来源：MCP 实时查询或本地 SQLite 历史库 */
  source: "mcp" | "sqlite";
  rows: AccessRowDTO[];
  page: number;
  pageSize: number;
  maxPages: number;
  sample: { size: number; hosts: AccessSampleHost[]; nodes: AccessSampleNode[] };
  nodeOptions: { nodeId: number; name: string; sogaNodeIds: number[] }[];
  history?: {
    coverage: {
      samples: number;
      cyclesOk: number;
      expectedCycles: number;
      firstBucket: number | null;
      lastBucket: number | null;
      exactMinutes: number;
    };
    series: { ts: number; total: number; up: number; down: number }[];
    sampleRows: number;
    exactMinutes: number;
  };
  fetchedAt: number;
  stale: boolean;
  warnings: string[];
};

export type InventorySummaryDTO = {
  confs: number;
  certs: number;
  versions: number;
  stacks: number;
  fetchedAt: number;
  warnings?: string[];
};

export type InventoryDTO = {
  confs: {
    id: number;
    name: string;
    certId: number;
    refCount: number;
    flags: { label: string; enabled: boolean }[];
    lines: RedactedLine[];
    instances: { id: number; name: string; nodeId: number; nodeName: string }[];
  }[];
  certs: {
    id: number;
    domain: string;
    autoRenew: boolean;
    provider: string;
    expiryTime: number;
    instances: number;
    confs: string[];
  }[];
  versions: {
    id: number;
    name: string;
    version: string;
    type: string;
    sort: number;
    refCount: number;
  }[];
  stacks: Stack[];
  groups: NodeGroup[];
  fetchedAt: number;
  warnings?: string[];
};

export type HealthDTO = {
  generatedAt: number;
  configured: boolean;
  connected: boolean;
  host: string;
  /** Where the effective endpoint comes from: saved settings or env vars. */
  source: "settings" | "env" | "none";
  calls: number;
  lastLatencyMs: number;
  lastOkAt: number;
  lastErrorAt: number;
  lastError: string | null;
  startedAt: number;
  panelVersion: string | null;
  panelTime: number | null;
  nodeCount: number | null;
  instanceCount: number | null;
  authEnabled: boolean;
  /** Public demo instance: synthetic data, write endpoints disabled. */
  demo: boolean;
  timezone: string;
  tzAbbr: string;
  cacheEntries: number;
  allowedTools: readonly string[];
  error?: string;
};

// ── Local history / situational awareness ───────────────────────────────────

export type CollectorStatusDTO = {
  enabled: boolean;
  running: boolean;
  lastRunAt: number;
  lastOkAt: number;
  lastErrorAt: number;
  lastError: string | null;
  failures: number;
  nextRunAt: number;
  cycleSec: number;
  intervalSec: number;
  retentionHours: number;
  lastBucket: number | null;
  firstBucket: number | null;
  samples: number;
  cyclesOk: number;
  cyclesFailed: number;
  trackerDomains: number;
  dbSizeBytes: number;
};

export type RiskBreakdownDTO = {
  key: string;
  label: string;
  score: number;
  max: number;
  detail: string;
};

export type AwarenessDomainDTO = {
  host: string;
  category: string;
  tracker: boolean;
  connections: number;
  users?: number;
  up: number;
  down: number;
};

export type AwarenessUserDTO = {
  rank: number;
  userId: number;
  userIps: string[];
  nodeIds: number[];
  connections: number;
  up: number;
  down: number;
  trackerConnections: number;
  trackerShare: number;
  trackerDomains: number;
  distinctHosts: number;
  score: number;
  level: RiskLevel;
  peakScore10m: number;
  trackerDomains10m: number;
  trackerConnections10m: number;
  priority: boolean;
  reasons: RiskReason[];
  breakdown: RiskBreakdownDTO[];
  topDomain: string | null;
  topDomains: AwarenessDomainDTO[];
  categories: { category: string; connections: number }[];
  events: AwarenessBehaviorEventDTO[];
};

export type AwarenessBehaviorEventDTO = {
  category: BehaviorEventCategory;
  label: string;
  score: number;
  detail: string;
};

export type AwarenessDTO = {
  generatedAt: number;
  range: AwarenessRangeKey;
  from: number;
  to: number;
  coverage: {
    samples: number;
    cyclesOk: number;
    expectedCycles: number;
    coverage: number;
    firstBucket: number | null;
    lastBucket: number | null;
    exact: { minutes: number; total: number; up: number; down: number } | null;
  };
  fleet: {
    sampledConnections: number;
    sampledUp: number;
    sampledDown: number;
    trackerConnections: number;
    trackerShare: number;
    users: number;
    trackerUsers: number;
    hosts: number;
    trackerDomains: number;
  };
  trend: { ts: number; sampled: number; tracker: number; users: number; trackerUsers: number }[];
  users: AwarenessUserDTO[];
  topDomains: AwarenessDomainDTO[];
  collector: CollectorStatusDTO;
  trackerList: { count: number };
  /** Optional soga node_id -> panel node name map for display. */
  nodeNames?: Record<string, string>;
  warnings: string[];
};

export type CollectorRunDTO = {
  ok: boolean;
  collected: number;
  failed: number;
  note: string;
  nextRunAt: number;
  error?: string;
};

export type StorageDTO = {
  generatedAt: number;
  store: { enabled: boolean; path: string; error: string | null };
  collector: CollectorStatusDTO;
  tracker: { source: string | null };
};

// ── Scheduled public-domain list sync ────────────────────────────────────────

export type DomainSyncSourceResultDTO = {
  id: string;
  name: string;
  category: string;
  ok: boolean;
  lines: number;
  domains: number;
  added: number;
  preserved: boolean;
  error: string | null;
};

export type DomainSyncResultDTO = {
  ok: boolean;
  trigger: "manual" | "schedule";
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  totalEntries: number;
  managedEntries: number;
  baseEntries: number;
  categoryCounts: Record<string, number>;
  sources: DomainSyncSourceResultDTO[];
  note: string;
  error: string | null;
};

export type DomainSyncStatusDTO = {
  running: boolean;
  enabled: boolean;
  intervalHours: number;
  sourceIds: string[];
  lastRunAt: number;
  lastOkAt: number;
  lastErrorAt: number;
  lastError: string | null;
  failures: number;
  nextRunAt: number;
  outputFile: string;
  managedDomains: number;
  baseDomains: number;
  lastResult: DomainSyncResultDTO | null;
};

export type DomainSyncViewDTO = {
  storeEnabled: boolean;
  storeError: string | null;
  demo: boolean;
  intervals: number[];
  settings: { enabled: boolean; intervalHours: number; sourceIds: string[]; updatedAt: number };
  status: DomainSyncStatusDTO;
};

export type DomainSyncActionDTO = {
  ok: boolean;
  view: DomainSyncViewDTO;
  result?: DomainSyncResultDTO;
};

// ── MCP endpoint settings (saved in SQLite, override env) ────────────────────

export type McpSource = "settings" | "env" | "none";

export type McpSettingsViewDTO = {
  storeEnabled: boolean;
  storeError: string | null;
  env: { url: string | null; credentialSet: boolean };
  saved: { url: string; credentialSet: boolean; updatedAt: number } | null;
  effective: { url: string; host: string; source: McpSource; credentialSet: boolean; configured: boolean };
  keyFile: string;
};

export type McpProbeDTO = { ok: boolean; panelVersion?: string; latencyMs?: number; error?: string };
