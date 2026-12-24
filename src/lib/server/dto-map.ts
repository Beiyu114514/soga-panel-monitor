import "server-only";
import type { NodeStatus, PanelNode } from "@/lib/soga/types";
import type { InstanceDTO, NodeDTO, PanelHostDTO } from "@/lib/shared/dto";
import type { PanelSnapshot, SogaNodeIndex } from "@/lib/server/panel-map";
import { parseSogaNodeIds } from "@/lib/shared/soga-config";

export function mapNode(
  snapshot: PanelSnapshot,
  index: SogaNodeIndex,
  node: PanelNode,
  now: number,
): NodeDTO {
  const status: NodeStatus | null = snapshot.statuses.get(node.id) ?? null;
  const instances = (snapshot.instancesByNode.get(node.id) ?? []).map<InstanceDTO>((inst) => {
    const rt = status?.instances ? status.instances[String(inst.id)] : undefined;
    return {
      id: inst.id,
      name: inst.name,
      status: status ? (rt?.status ?? "stopped") : "unknown",
      version: rt?.version ?? "",
      cpu: rt?.cpu ?? null,
      mem: rt?.mem ?? null,
      tcp: rt?.tcp_count ?? 0,
      udp: rt?.udp_count ?? 0,
      upBps: rt?.net_io?.up ?? 0,
      downBps: rt?.net_io?.down ?? 0,
      sentTotal: rt?.net_traffic?.sent ?? 0,
      recvTotal: rt?.net_traffic?.recv ?? 0,
      sogaNodeIds: parseSogaNodeIds(inst.config),
      confIds: inst.confs.map((c) => c.conf_id),
      guard: inst.guard,
      autoUpdate: inst.auto_update,
      confVersion: inst.conf_version,
    };
  });

  const reportAt = status?.time ?? null;
  const checkInterval = node.check_interval || 60;
  const stale =
    status != null &&
    reportAt != null &&
    now - reportAt > Math.max(180_000, checkInterval * 3 * 1000);

  return {
    id: node.id,
    name: node.name,
    remark: node.remark,
    groups: node.groups.map((g) => ({ id: g.id, name: g.name })),
    online: status != null,
    stale,
    reportAt,
    lastSeenAt: node.last_access_time,
    checkInterval,
    clientVersion: status?.version ?? "",
    overLimit: node.over_limit,
    errorMsg: status?.error_msg?.trim() ?? "",
    cpu: status?.cpu ?? null,
    memUsed: status?.mem.current ?? null,
    memTotal: status?.mem.total ?? null,
    swapUsed: status?.swap?.current ?? null,
    swapTotal: status?.swap?.total ?? null,
    diskUsed: status?.disk.current ?? null,
    diskTotal: status?.disk.total ?? null,
    loads: status?.loads ?? [],
    uptime: status?.uptime ?? null,
    tcp: status?.tcp_count ?? 0,
    udp: status?.udp_count ?? 0,
    upBps: status?.net_io.up ?? 0,
    downBps: status?.net_io.down ?? 0,
    sentTotal: status?.net_traffic.sent ?? 0,
    recvTotal: status?.net_traffic.recv ?? 0,
    instances,
    sogaNodeIds: index.byPanelNode.get(node.id) ?? [],
  };
}

export function mapPanelHost(snapshot: PanelSnapshot): PanelHostDTO | null {
  const h = snapshot.panelHost;
  if (!h?.status) return null;
  const s = h.status;
  return {
    name: h.node.name,
    version: s.version,
    cpu: s.cpu,
    memUsed: s.mem.current,
    memTotal: s.mem.total,
    diskUsed: s.disk.current,
    diskTotal: s.disk.total,
    uptime: s.uptime,
    upBps: s.net_io.up,
    downBps: s.net_io.down,
    tcp: s.tcp_count,
    udp: s.udp_count,
    load1: s.loads[0] ?? 0,
    reportAt: s.time,
  };
}
