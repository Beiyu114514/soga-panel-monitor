import { z } from "zod";

/**
 * Read-only tools only. Write tools (node.add, instance.restart, …) are never
 * reachable from this dashboard, even though the token could call them.
 */
export const READ_ONLY_TOOLS = [
  "system.status",
  "node.list",
  "node.get",
  "node.status",
  "node.metrics",
  "node_group.list",
  "instance.list",
  "instance.get",
  "conf.list",
  "conf.get",
  "cert.list",
  "version.list",
  "stack.list",
  "stack.get",
  "access_log.query",
] as const;

export type ReadOnlyTool = (typeof READ_ONLY_TOOLS)[number];

const Num = z.number();
const MaybeNum = z.number().nullish();

export const NodeSchema = z
  .object({
    id: Num,
    name: z.string(),
    remark: z.string().default(""),
    group_ids: z.array(Num).default([]),
    groups: z.array(z.object({ id: Num, name: z.string() })).default([]),
    log_level: z.string().default(""),
    check_interval: Num.default(0),
    last_access_time: Num.default(0),
    notified_offline: z.boolean().default(false),
    instance_count: Num.default(0),
    sort: Num.default(0),
    over_limit: z.boolean().default(false),
    ssh_address: z.string().default(""),
    ssh_port: Num.default(0),
    ssh_type: z.string().default(""),
    ssh_username: z.string().default(""),
  })
  .passthrough();
export type PanelNode = z.infer<typeof NodeSchema>;

export const InstanceRuntimeSchema = z.object({
  status: z.enum(["running", "abnormal", "stopped"]).catch("stopped"),
  version: z.string().default(""),
  cpu: MaybeNum,
  mem: MaybeNum,
  tcp_count: MaybeNum,
  udp_count: MaybeNum,
  net_io: z.object({ up: Num, down: Num }).nullish(),
  net_traffic: z.object({ sent: Num, recv: Num }).nullish(),
});
export type InstanceRuntime = z.infer<typeof InstanceRuntimeSchema>;

export const NodeStatusSchema = z.object({
  time: Num,
  version: z.string().default(""),
  error_msg: z.string().default(""),
  instances: z.record(z.string(), InstanceRuntimeSchema).nullish(),
  cpu: Num,
  mem: z.object({ current: Num, total: Num }),
  swap: z.object({ current: Num, total: Num }).nullish(),
  disk: z.object({ current: Num, total: Num }),
  uptime: Num,
  loads: z.array(Num).default([]),
  tcp_count: Num,
  udp_count: Num,
  net_io: z.object({ up: Num, down: Num }),
  net_traffic: z.object({ sent: Num, recv: Num }),
});
export type NodeStatus = z.infer<typeof NodeStatusSchema>;

export const SystemStatusSchema = z.object({
  current_time: Num,
  version: z.string().default(""),
  results: z.array(
    z.object({
      node: NodeSchema,
      status: NodeStatusSchema.nullable(),
    }),
  ),
});
export type SystemStatus = z.infer<typeof SystemStatusSchema>;

export const InstanceSchema = z.object({
  id: Num,
  node_id: Num,
  name: z.string(),
  version_id: Num.default(0),
  auto_update: z.boolean().default(false),
  update_at: Num.default(0),
  restart_at: Num.default(0),
  cert_id: Num.default(0),
  conf_version: Num.default(2),
  guard: z.boolean().default(false),
  notified_stopped: z.boolean().default(false),
  sort: Num.default(0),
  config: z.string().default(""),
  confs: z
    .array(
      z.object({
        id: Num.optional(),
        instance_id: Num.optional(),
        conf_id: Num,
        sort: Num.default(0),
      }),
    )
    .default([]),
});
export type Instance = z.infer<typeof InstanceSchema>;

export const MetricsPointSchema = z.object({
  ts: Num,
  samples: Num.default(0),
  cpu: Num,
  mem_used: Num,
  mem_total: Num,
  swap_used: Num.default(0),
  swap_total: Num.default(0),
  disk_used: Num.default(0),
  disk_total: Num.default(0),
  load1: Num.default(0),
  load5: Num.default(0),
  load15: Num.default(0),
  tcp_count: Num.default(0),
  udp_count: Num.default(0),
  up: Num.default(-1),
  down: Num.default(-1),
  sent: Num.default(-1),
  recv: Num.default(-1),
});
export type MetricsPoint = z.infer<typeof MetricsPointSchema>;

export const MetricsSchema = z.object({
  level: Num,
  list: z.array(MetricsPointSchema),
});
export type Metrics = z.infer<typeof MetricsSchema>;

export const AccessRowSchema = z.object({
  site: z.string().default(""),
  start_time: Num,
  end_time: Num,
  finished: z.boolean().default(false),
  network: z.string().default(""),
  node_id: Num,
  user_id: Num,
  user_ip: z.string().default(""),
  host: z.string().default(""),
  dest_ip: z.string().default(""),
  dest_port: Num.default(0),
  up: Num,
  down: Num,
});
export type AccessRow = z.infer<typeof AccessRowSchema>;

export const AccessQuerySchema = z.object({
  total: Num,
  up: Num,
  down: Num,
  list: z.array(AccessRowSchema),
});
export type AccessQueryResult = z.infer<typeof AccessQuerySchema>;

export const ConfSchema = z.object({
  id: Num,
  name: z.string(),
  cert_id: Num.default(0),
  config: z.string().default(""),
  dns_config: z.string().default(""),
  route_config: z.string().default(""),
  block_list: z.string().default(""),
  white_list: z.string().default(""),
  config_enable: z.boolean().default(false),
  dns_config_enable: z.boolean().default(false),
  route_config_enable: z.boolean().default(false),
  block_list_enable: z.boolean().default(false),
  white_list_enable: z.boolean().default(false),
  sort: Num.default(0),
  ref_count: Num.default(0),
  instances: z
    .array(
      z.object({
        id: Num,
        name: z.string(),
        node_id: Num,
        node_name: z.string(),
      }),
    )
    .optional(),
});
export type Conf = z.infer<typeof ConfSchema>;

export const CertSchema = z.object({
  id: Num,
  domain: z.string().default(""),
  auto_renew: z.boolean().default(false),
  email: z.string().default(""),
  provider: z.string().default(""),
  expiry_time: Num.default(0),
  sort: Num.default(0),
  instances: z
    .array(z.object({ id: Num, name: z.string(), node_id: Num, node_name: z.string() }))
    .default([]),
  confs: z.array(z.object({ id: Num, name: z.string() })).default([]),
});
export type Cert = z.infer<typeof CertSchema>;

export const VersionSchema = z.object({
  id: Num,
  type: z.string().default(""),
  name: z.string().default(""),
  version: z.string().default(""),
  sort: Num.default(0),
  ref_count: Num.default(0),
});
export type Version = z.infer<typeof VersionSchema>;

export const StackSchema = z
  .object({
    id: Num,
    name: z.string(),
    images: z.array(z.string()).default([]),
    stopped: z.boolean().default(false),
    machines: z
      .array(
        z.object({
          node_id: Num,
          state: z.string(),
          message: z.string().default(""),
        }),
      )
      .default([]),
  })
  .passthrough();
export type Stack = z.infer<typeof StackSchema>;

export const NodeGroupSchema = z.object({
  id: Num,
  name: z.string(),
  sort: Num.default(0),
});
export type NodeGroup = z.infer<typeof NodeGroupSchema>;

export function listSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({ total: Num.default(0), list: z.array(item) });
}
