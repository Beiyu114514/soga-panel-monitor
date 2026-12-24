import { ACCESS_RANGE_MS, type AccessQueryDTO, type AccessRangeKey, type AccessSortKey, type HostMode } from "@/lib/shared/dto";
import { clamp } from "@/lib/shared/format";

export const MAX_PAGE_PRODUCT = 2000;
export const SAMPLE_PAGE_SIZE = 200;
export const ACCESS_ALIGN_MS = 30_000;

const SORT_KEYS: AccessSortKey[] = ["start_time", "end_time", "duration", "up", "down", "traffic"];
const HOST_MODES: HostMode[] = ["contains", "exact", "suffix"];
const RANGE_KEYS: AccessRangeKey[] = ["15m", "1h", "6h", "24h", "3d"];
const PAGE_SIZES = [25, 50, 100];

export function parseAccessQuery(sp: URLSearchParams): AccessQueryDTO {
  const rangeRaw = sp.get("range") ?? "1h";
  const range = (RANGE_KEYS as string[]).includes(rangeRaw) ? (rangeRaw as AccessRangeKey) : "1h";

  const nodeRaw = sp.get("node");
  const nodeId = nodeRaw && /^\d+$/.test(nodeRaw) ? Number(nodeRaw) : null;

  const host = (sp.get("host") ?? "").trim().slice(0, 255);
  const modeRaw = sp.get("mode") ?? "contains";
  const hostMode = (HOST_MODES as string[]).includes(modeRaw) ? (modeRaw as HostMode) : "contains";

  const networkRaw = sp.get("network") ?? "";
  const network = networkRaw === "tcp" || networkRaw === "udp" ? networkRaw : "";

  const int = (key: string, min: number, max: number): number | null => {
    const raw = sp.get(key);
    if (!raw || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    if (n < min) return null;
    return Math.min(n, max);
  };

  const port = int("port", 1, 65535);
  const userId = int("user", 0, Number.MAX_SAFE_INTEGER);
  const minDown = int("minDown", 1, Number.MAX_SAFE_INTEGER);
  const ipPrefix = (sp.get("ip") ?? "").trim().slice(0, 64);

  const sortRaw = sp.get("sort") ?? "start_time";
  const sort = (SORT_KEYS as string[]).includes(sortRaw) ? (sortRaw as AccessSortKey) : "start_time";
  const desc = sp.get("desc") !== "0";

  const sizeRaw = Number(sp.get("size") ?? 50);
  const pageSize = PAGE_SIZES.includes(sizeRaw) ? sizeRaw : 50;
  const pageRaw = Number(sp.get("page") ?? 1);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;

  return {
    range,
    from: 0,
    to: 0,
    nodeId,
    host,
    hostMode,
    network,
    port,
    userId,
    ipPrefix,
    minDown,
    sort,
    desc,
    page,
    pageSize,
  };
}

/** Keep the span strictly under 24 h so the MCP limit never trips. */
export function accessWindow(range: AccessRangeKey, now = Date.now()): { from: number; to: number; page: number; maxPages: number } {
  const to = Math.floor(now / ACCESS_ALIGN_MS) * ACCESS_ALIGN_MS;
  const from = to - ACCESS_RANGE_MS[range] + 1000;
  return { from, to, page: 1, maxPages: 1 };
}

export function maxPagesFor(pageSize: number): number {
  return Math.max(1, Math.floor(MAX_PAGE_PRODUCT / pageSize));
}

export function clampPage(page: number, pageSize: number): number {
  return clamp(page, 1, maxPagesFor(pageSize));
}

export function accessBaseArgs(
  query: Pick<AccessQueryDTO, "host" | "hostMode" | "network" | "port" | "userId" | "ipPrefix" | "minDown">,
  from: number,
  to: number,
  sogaIds: number[] | null,
): Record<string, unknown> {
  const args: Record<string, unknown> = { start_from: from, start_to: to };
  if (query.host) {
    args.host = query.host;
    args.host_mode = query.hostMode;
  }
  if (query.network) args.networks = [query.network];
  if (query.port != null) args.dest_ports = [query.port];
  if (query.userId != null) args.user_ids = [query.userId];
  if (query.ipPrefix) args.user_ip = query.ipPrefix;
  if (query.minDown != null) args.min_down = query.minDown;
  if (sogaIds && sogaIds.length > 0) args.node_ids = sogaIds;
  return args;
}
