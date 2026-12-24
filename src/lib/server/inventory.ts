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
import type { InventoryDTO } from "@/lib/shared/dto";
import { redactConfigLines } from "@/lib/shared/soga-config";

export async function getInventory(): Promise<InventoryDTO> {
  const [confsRes, certsRes, versionsRes, stacksRes, groupsRes] = await Promise.allSettled([
    callTool("conf.list", {}, listSchema(ConfSchema), { cacheMs: 300_000 }),
    callTool("cert.list", {}, listSchema(CertSchema), { cacheMs: 300_000 }),
    callTool("version.list", {}, listSchema(VersionSchema), { cacheMs: 300_000 }),
    callTool("stack.list", {}, listSchema(StackSchema), { cacheMs: 300_000 }),
    callTool("node_group.list", {}, listSchema(NodeGroupSchema), { cacheMs: 300_000 }),
  ]);

  const confsRaw = confsRes.status === "fulfilled" ? confsRes.value.data.list : [];
  const confDetails = await Promise.all(
    confsRaw.map(async (c) => {
      try {
        const res = await callTool("conf.get", { id: c.id }, ConfSchema, { cacheMs: 300_000 });
        return { conf: c, instances: res.data.instances ?? [] };
      } catch {
        return { conf: c, instances: [] };
      }
    }),
  );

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
    stacks: pick(stacksRes),
    groups: pick(groupsRes),
    fetchedAt: Date.now(),
  };
}
