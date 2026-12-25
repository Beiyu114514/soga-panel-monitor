import "server-only";
import { callTool } from "@/lib/mcp/client";
import {
  CertSchema,
  ConfSchema,
  NodeGroupSchema,
  StackSchema,
  VersionSchema,
  listSchema,
} from "@/lib/soga/types";
import type { InventoryDTO, InventorySummaryDTO } from "@/lib/shared/dto";
import { redactConfigLines } from "@/lib/shared/soga-config";

const CONF_DETAIL_CONCURRENCY = 5;

async function mapBounded<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

/** Lightweight counts for the Settings page — avoids N+1 `conf.get` fan-out. */
export async function getInventorySummary(): Promise<InventorySummaryDTO> {
  const results = await Promise.allSettled([
    callTool("conf.list", {}, listSchema(ConfSchema), { cacheMs: 300_000 }),
    callTool("cert.list", {}, listSchema(CertSchema), { cacheMs: 300_000 }),
    callTool("version.list", {}, listSchema(VersionSchema), { cacheMs: 300_000 }),
    callTool("stack.list", {}, listSchema(StackSchema), { cacheMs: 300_000 }),
  ]);
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (rejected.length === results.length) throw rejected[0].reason;

  const labels = ["配置", "证书", "版本", "Docker 服务"];
  const failedLabels = results
    .map((r, i) => (r.status === "rejected" ? labels[i] : null))
    .filter((x): x is string => x !== null);
  const warnings =
    failedLabels.length > 0 ? [`部分资源清单暂未取到（${failedLabels.join("、")}），其余数据不受影响`] : [];

  const countOf = (r: PromiseSettledResult<{ data: { list: unknown[] } }>) =>
    r.status === "fulfilled" ? r.value.data.list.length : 0;

  return {
    confs: countOf(results[0]),
    certs: countOf(results[1]),
    versions: countOf(results[2]),
    stacks: countOf(results[3]),
    fetchedAt: Date.now(),
    warnings,
  };
}

export async function getInventory(): Promise<InventoryDTO> {
  const results = await Promise.allSettled([
    callTool("conf.list", {}, listSchema(ConfSchema), { cacheMs: 300_000 }),
    callTool("cert.list", {}, listSchema(CertSchema), { cacheMs: 300_000 }),
    callTool("version.list", {}, listSchema(VersionSchema), { cacheMs: 300_000 }),
    callTool("stack.list", {}, listSchema(StackSchema), { cacheMs: 300_000 }),
    callTool("node_group.list", {}, listSchema(NodeGroupSchema), { cacheMs: 300_000 }),
  ]);
  const [confsRes, certsRes, versionsRes, stacksRes, groupsRes] = results;

  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (rejected.length === results.length) {
    throw rejected[0].reason;
  }

  const labels = ["配置", "证书", "版本", "Docker 服务", "节点分组"];
  const failedLabels = results
    .map((r, i) => (r.status === "rejected" ? labels[i] : null))
    .filter((x): x is string => x !== null);
  const warnings =
    failedLabels.length > 0 ? [`部分资源清单暂未取到（${failedLabels.join("、")}），其余数据不受影响`] : [];

  const confsRaw = confsRes.status === "fulfilled" ? confsRes.value.data.list : [];
  const confDetails = await mapBounded(confsRaw, CONF_DETAIL_CONCURRENCY, async (c) => {
    try {
      const res = await callTool("conf.get", { id: c.id }, ConfSchema, { cacheMs: 300_000 });
      return { conf: c, instances: res.data.instances ?? [] };
    } catch {
      return { conf: c, instances: [] };
    }
  });

  const pick = <T,>(r: PromiseSettledResult<{ data: { list: T[] } }>): T[] =>
    r.status === "fulfilled" ? r.value.data.list : [];

  return {
    confs: confDetails.map(({ conf, instances }) => ({
      id: conf.id,
      name: conf.name,
      certId: conf.cert_id,
      refCount: conf.ref_count,
      flags: [
        { label: "主配置", enabled: conf.config_enable },
        { label: "DNS", enabled: conf.dns_config_enable },
        { label: "路由", enabled: conf.route_config_enable },
        { label: "黑名单", enabled: conf.block_list_enable },
        { label: "白名单", enabled: conf.white_list_enable },
      ],
      lines: redactConfigLines(conf.config),
      instances: instances.map((i) => ({
        id: i.id,
        name: i.name,
        nodeId: i.node_id,
        nodeName: i.node_name,
      })),
    })),
    certs: pick(certsRes).map((c) => ({
      id: c.id,
      domain: c.domain,
      autoRenew: c.auto_renew,
      provider: c.provider,
      expiryTime: c.expiry_time,
      instances: c.instances.length,
      confs: c.confs.map((x) => x.name),
    })),
    versions: pick(versionsRes).map((v) => ({
      id: v.id,
      name: v.name,
      version: v.version,
      type: v.type,
      sort: v.sort,
      refCount: v.ref_count,
    })),
    stacks: pick(stacksRes).map((s) => ({
      id: s.id,
      name: s.name,
      images: s.images,
      stopped: s.stopped,
      machines: s.machines.map((m) => ({
        node_id: m.node_id,
        state: m.state,
        message: m.message,
      })),
    })),
    groups: pick(groupsRes),
    fetchedAt: Date.now(),
    warnings,
  };
}
