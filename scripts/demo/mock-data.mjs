/**
 * Deterministic synthetic soga-panel data for the public demo.
 *
 * Nothing here talks to the real panel or reads real access logs: nodes,
 * metrics and connections are generated from seeded hashes so every request
 * agrees with the previous one and restarts look identical.
 */

// ── deterministic randomness ──────────────────────────────────────────────────

function h32(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = (key) => mulberry(h32(key))();
const pick = (arr, r) => arr[Math.min(arr.length - 1, Math.floor(r * arr.length))];

// ── fleet ─────────────────────────────────────────────────────────────────────

export const GROUPS = [
  { id: 1, name: "香港", sort: 1 },
  { id: 2, name: "日本", sort: 2 },
  { id: 3, name: "新加坡", sort: 3 },
  { id: 4, name: "欧美", sort: 4 },
];

const NODE_DEFS = [
  { id: 1, name: "香港 HKG-01", remark: "主力节点", group: 1, weight: 1.7, mem: 8, disk: 80, cpuBias: 8, inst: ["hk01-vless", "hk01-hy2"] },
  { id: 2, name: "香港 HKG-02", remark: "", group: 1, weight: 1.3, mem: 8, disk: 80, cpuBias: 4, inst: ["hk02-trojan"] },
  { id: 3, name: "香港 HKG-03", remark: "备用", group: 1, weight: 0.8, mem: 4, disk: 60, cpuBias: -4, inst: ["hk03-vless"] },
  { id: 4, name: "日本 NRT-01", remark: "", group: 2, weight: 1.5, mem: 8, disk: 80, cpuBias: 6, inst: ["jp01-vless", "jp01-ss"] },
  { id: 5, name: "日本 NRT-02", remark: "", group: 2, weight: 1.1, mem: 8, disk: 80, cpuBias: 2, inst: ["jp02-vmess"] },
  { id: 6, name: "日本 KIX-01", remark: "", group: 2, weight: 0.9, mem: 4, disk: 60, cpuBias: 0, inst: ["jp03-vless"] },
  { id: 7, name: "新加坡 SIN-01", remark: "高负载观察", group: 3, weight: 1.4, mem: 8, disk: 80, cpuBias: 34, inst: ["sg01-vless", "sg01-hy2"] },
  { id: 8, name: "新加坡 SIN-02", remark: "", group: 3, weight: 1.1, mem: 8, disk: 80, cpuBias: 3, inst: ["sg02-trojan"] },
  { id: 9, name: "美国 LAX-01", remark: "", group: 4, weight: 1.0, mem: 16, disk: 120, cpuBias: 1, inst: ["us01-vless"] },
  { id: 10, name: "德国 FRA-01", remark: "", group: 4, weight: 0.7, mem: 8, disk: 80, cpuBias: 0, inst: ["de01-vless", "de01-ss"], offline: true },
  { id: 11, name: "香港 HKG-04", remark: "", group: 1, weight: 1.0, mem: 8, disk: 80, cpuBias: 2, inst: ["hk04-vless"], stale: true },
  { id: 12, name: "日本 NRT-03", remark: "超出授权数量", group: 2, weight: 1.2, mem: 8, disk: 80, cpuBias: 5, inst: ["jp04-vless"], overLimit: true },
];

// soga node ids deliberately mirror scripts/seed-demo.mjs so the seeded
// history and live traffic resolve to the same node names.
const SOGA_IDS = [4, 17, 28, 35, 39, 44, 65, 76, 87, 99, 112, 118, 124, 131, 138, 144];

/** soga instance ids the seeded history uses, so names resolve in every view. */
export const DEMO_SOGA_NODE_IDS = [4, 17, 28, 35, 39, 44, 65, 76, 87, 99];

export const NODES = [];
export const INSTANCES = [];
let instanceId = 11;
let sogaCursor = 0;
for (const def of NODE_DEFS) {
  const group = GROUPS.find((g) => g.id === def.group);
  const node = {
    id: def.id,
    name: def.name,
    remark: def.remark,
    group_ids: [def.group],
    groups: group ? [{ id: group.id, name: group.name }] : [],
    log_level: "info",
    check_interval: 60,
    last_access_time: 0,
    notified_offline: false,
    instance_count: def.inst.length,
    sort: def.id,
    over_limit: Boolean(def.overLimit),
    ssh_address: "",
    ssh_port: 22,
    ssh_type: "password",
    ssh_username: "root",
    _def: def,
  };
  NODES.push(node);
  for (const name of def.inst) {
    const sogaId = SOGA_IDS[sogaCursor++ % SOGA_IDS.length];
    INSTANCES.push({
      id: instanceId,
      node_id: def.id,
      name,
      nodeName: def.name,
      sogaId,
      config: [
        "server_type=vmess",
        `node_id=${sogaId}`,
        "listen_port=443",
        "soga_key=demo-not-a-real-key",
        "webapi_key=demo-placeholder",
      ].join("\n"),
    });
    instanceId++;
  }
}

const NODE_BY_ID = new Map(NODES.map((n) => [n.id, n]));
const INSTANCES_BY_NODE = new Map();
for (const inst of INSTANCES) {
  const list = INSTANCES_BY_NODE.get(inst.node_id) ?? [];
  list.push(inst);
  INSTANCES_BY_NODE.set(inst.node_id, list);
}
const SOGA_TO_INSTANCE = new Map(INSTANCES.map((i) => [i.sogaId, i]));

export function nodeList() {
  return { total: NODES.length, list: NODES.map(strip) };
}

function strip(node) {
  const { _def, ...rest } = node;
  void _def;
  return rest;
}

export function nodeById(id) {
  const node = NODE_BY_ID.get(id);
  return node ? strip(node) : null;
}

export function instanceList(nodeId) {
  const list = (INSTANCES_BY_NODE.get(nodeId) ?? []).map((inst) => {
    const { nodeName, sogaId, ...rest } = inst;
    void nodeName;
    void sogaId;
    return rest;
  });
  return { total: list.length, list };
}

export function instanceById(id) {
  const inst = INSTANCES.find((i) => i.id === id);
  if (!inst) return null;
  const { nodeName, sogaId, ...rest } = inst;
  void nodeName;
  void sogaId;
  return rest;
}

// ── confs / certs / versions / stacks ────────────────────────────────────────

export const CONFS = [
  {
    id: 1,
    name: "默认出站",
    cert_id: 1,
    config: ["server_type=vmess", "listen_port=443", "udp=1", "soga_key=demo-not-a-real-key"].join("\n"),
    dns_config: "nameserver=223.5.5.5\nnameserver=1.1.1.1",
    route_config: "",
    block_list: "",
    white_list: "",
    config_enable: true,
    dns_config_enable: true,
    route_config_enable: false,
    block_list_enable: false,
    white_list_enable: false,
    sort: 1,
  },
  {
    id: 2,
    name: "流媒体解锁",
    cert_id: 0,
    config: ["server_type=trojan", "listen_port=8443", "soga_key=demo-not-a-real-key"].join("\n"),
    dns_config: "",
    route_config: "domain(geosite:netflix)=proxy",
    block_list: "",
    white_list: "",
    config_enable: true,
    dns_config_enable: false,
    route_config_enable: true,
    block_list_enable: false,
    white_list_enable: false,
    sort: 2,
  },
  {
    id: 3,
    name: "广告拦截",
    cert_id: 2,
    config: ["server_type=ss", "listen_port=9443", "soga_key=demo-not-a-real-key"].join("\n"),
    dns_config: "",
    route_config: "",
    block_list: "doubleclick.net\ngoogle-analytics.com\numeng.com",
    white_list: "",
    config_enable: true,
    dns_config_enable: false,
    route_config_enable: false,
    block_list_enable: true,
    white_list_enable: false,
    sort: 3,
  },
];

export function confList() {
  return {
    total: CONFS.length,
    list: CONFS.map((c) => ({ ...c, ref_count: INSTANCES.filter((_, i) => i % CONFS.length === c.id % CONFS.length).length })),
  };
}

export function confById(id) {
  const conf = CONFS.find((c) => c.id === id);
  if (!conf) return null;
  const users = INSTANCES.filter((_, i) => i % CONFS.length === id % CONFS.length);
  return {
    ...conf,
    ref_count: users.length,
    instances: users.map((i) => ({ id: i.id, name: i.name, node_id: i.node_id, node_name: i.nodeName })),
  };
}

const CERTS = [
  { id: 1, domain: "*.demo-hk.example", auto_renew: true, email: "ops@example.com", provider: "cloudflare", days: 64, instances: [1, 2, 3] },
  { id: 2, domain: "*.demo-jp.example", auto_renew: true, email: "ops@example.com", provider: "cloudflare", days: 21, instances: [4, 5, 6] },
  { id: 3, domain: "demo-sg.example", auto_renew: false, email: "", provider: "", days: 6, instances: [7, 8] },
];

export function certList(now = Date.now()) {
  return {
    total: CERTS.length,
    list: CERTS.map((c) => ({
      id: c.id,
      domain: c.domain,
      auto_renew: c.auto_renew,
      email: c.email,
      provider: c.provider,
      expiry_time: now + c.days * 86_400_000,
      sort: c.id,
      instances: c.instances.map((id) => {
        const inst = INSTANCES.find((i) => i.id === id);
        return { id, name: inst?.name ?? `inst-${id}`, node_id: inst?.node_id ?? 0, node_name: inst?.nodeName ?? "" };
      }),
      confs: CONFS.filter((conf) => conf.cert_id === c.id).map((conf) => ({ id: conf.id, name: conf.name })),
    })),
  };
}

const VERSIONS = [
  { id: 1, type: "online", name: "soga v3.1.0", version: "3.1.0", sort: 1 },
  { id: 2, type: "online", name: "soga v3.0.4", version: "3.0.4", sort: 2 },
  { id: 3, type: "offline", name: "soga v2.9.7 (内置)", version: "2.9.7", sort: 3 },
];

export function versionList() {
  return { total: VERSIONS.length, list: VERSIONS.map((v) => ({ ...v, ref_count: 4 + (v.id === 1 ? 6 : 0) })) };
}

const STACKS = [
  {
    id: 1,
    name: "monitoring",
    images: ["prom/prometheus:v2.54", "grafana/grafana:11.2"],
    stopped: false,
    machines: [
      { node_id: 0, state: "running", message: "2/2 containers" },
      { node_id: 1, state: "running", message: "2/2 containers" },
      { node_id: 4, state: "running", message: "2/2 containers" },
    ],
  },
  {
    id: 2,
    name: "uptime",
    images: ["louislam/uptime-kuma:1"],
    stopped: false,
    machines: [
      { node_id: 0, state: "running", message: "1/1 containers" },
      { node_id: 10, state: "offline", message: "节点离线" },
    ],
  },
];

export function stackList() {
  return { total: STACKS.length, list: STACKS };
}

export function stackById(id) {
  return STACKS.find((s) => s.id === id) ?? null;
}

export function groupList() {
  return { total: GROUPS.length, list: GROUPS };
}

// ── live status ──────────────────────────────────────────────────────────────

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

function hourOf(ts) {
  // Asia/Shanghai
  return (((ts + 8 * 3600_000) / 3600_000) % 24 + 24) % 24;
}

function diurnal(ts) {
  const h = hourOf(ts);
  return 0.32 + 0.68 * Math.max(0, Math.sin(((h - 3) / 24) * Math.PI * 2)) ** 2;
}

function point(node, ts) {
  const key = `m:${node.id}:${Math.floor(ts / 60_000)}`;
  const jitter = (k) => rnd(`${key}:${k}`);
  const d = diurnal(ts);
  const cpu = Math.max(1, Math.min(99, 14 + 10 * Math.sin(ts / 7_200_000 + node.id) + node._def.cpuBias + jitter("c") * 9));
  const memTotal = node._def.mem * GIB;
  const memUsed = Math.round(memTotal * (0.34 + 0.18 * d + jitter("m0") * 0.08));
  const diskTotal = node._def.disk * GIB;
  const diskUsed = Math.round(diskTotal * (0.41 + 0.05 * jitter("d0")));
  const up = Math.round(node._def.weight * (1.1 + 2.4 * d) * MIB * (0.6 + jitter("u") * 0.8));
  const down = Math.round(node._def.weight * (9 + 22 * d) * MIB * (0.6 + jitter("w") * 0.8));
  const tcp = Math.round(node._def.weight * (180 + 150 * d) * (0.7 + jitter("t") * 0.6));
  const udp = Math.round(node._def.weight * (18 + 12 * d) * (0.5 + jitter("p") * 0.8));
  return {
    ts,
    samples: 12,
    cpu: Math.round(cpu * 10) / 10,
    mem_used: memUsed,
    mem_total: memTotal,
    swap_used: Math.round(memTotal * 0.02),
    swap_total: Math.round(memTotal * 0.25),
    disk_used: diskUsed,
    disk_total: diskTotal,
    load1: Math.round(cpu / 12 * 100) / 100,
    load5: Math.round(cpu / 14 * 100) / 100,
    load15: Math.round(cpu / 16 * 100) / 100,
    tcp_count: tcp,
    udp_count: udp,
    up,
    down,
    // Per-point byte deltas; node.metrics reports increments for the bucket.
    sent: up,
    recv: down,
  };
}

export function metricsSeries(nodeId, from, to) {
  const node = NODE_BY_ID.get(nodeId);
  if (!node) return null;
  const span = Math.max(0, to - from);
  const level = span <= 3 * 3600_000 ? 60 : span <= 27 * 3600_000 ? 300 : 3600;
  const step = level * 1000;
  const start = Math.ceil(from / step) * step;
  const list = [];
  for (let ts = start; ts <= to; ts += step) {
    const p = point(node, ts);
    // sent/recv are byte increments for the point's bucket, per the tool contract.
    p.sent = Math.round(p.up * level);
    p.recv = Math.round(p.down * level);
    p.ts = ts;
    list.push(p);
  }
  return { level, list };
}

function liveStatus(node, now) {
  const uptime = 86_400 * 6 + node.id * 5_400;
  const p = point(node, now - 20_000);
  const instances = {};
  for (const [i, inst] of (INSTANCES_BY_NODE.get(node.id) ?? []).entries()) {
    const stopped = node.id === 3 && i === 0;
    const abnormal = node.id === 7 && i === 1;
    instances[String(inst.id)] = {
      status: stopped ? "stopped" : abnormal ? "abnormal" : "running",
      version: node.id === 12 ? "3.0.4" : "3.1.0",
      cpu: stopped ? null : Math.round((p.cpu / Math.max(1, node.instance_count)) * 10) / 10,
      mem: stopped ? null : Math.round(p.mem_used * 0.4),
      tcp_count: stopped ? 0 : Math.round(p.tcp_count / Math.max(1, node.instance_count)),
      udp_count: stopped ? 0 : Math.round(p.udp_count / Math.max(1, node.instance_count)),
      net_io: stopped ? null : { up: Math.round(p.up / 2), down: Math.round(p.down / 2) },
      net_traffic: stopped ? null : { sent: p.sent, recv: p.recv },
    };
  }
  const sentTotal = Math.round(uptime * p.up * 0.9);
  const recvTotal = Math.round(uptime * p.down * 0.9);
  for (const key of Object.keys(instances)) {
    const rt = instances[key];
    if (rt.net_traffic) {
      rt.net_traffic = {
        sent: Math.round(sentTotal / Math.max(1, node.instance_count)),
        recv: Math.round(recvTotal / Math.max(1, node.instance_count)),
      };
    }
  }
  return {
    time: now - (node.id % 4) * 9_000,
    version: "2.1.4",
    error_msg: node.id === 12 ? "授权节点数量已超出，请检查面板授权" : "",
    instances,
    cpu: Math.round(Math.min(99, p.cpu) * 10) / 10,
    mem: { current: p.mem_used, total: p.mem_total },
    swap: { current: p.swap_used, total: p.swap_total },
    disk: { current: p.disk_used, total: p.disk_total },
    uptime,
    loads: [p.load1, p.load5, p.load15],
    tcp_count: p.tcp_count,
    udp_count: p.udp_count,
    net_io: { up: p.up, down: p.down },
    net_traffic: { sent: sentTotal, recv: recvTotal },
  };
}

const PANEL_HOST = {
  id: 0,
  name: "面板本机",
  remark: "",
  group_ids: [],
  groups: [],
  log_level: "info",
  check_interval: 30,
  last_access_time: 0,
  notified_offline: false,
  instance_count: 0,
  sort: 0,
  over_limit: false,
  ssh_address: "",
  ssh_port: 22,
  ssh_type: "password",
  ssh_username: "root",
};

export function systemStatus(now = Date.now()) {
  const results = [];
  const hostPoint = point({ id: 0, _def: { mem: 16, disk: 200, weight: 0.4, cpuBias: 2 } }, now - 15_000);
  results.push({
    node: PANEL_HOST,
    status: {
      time: now - 15_000,
      version: "1.3.0",
      error_msg: "",
      instances: {},
      cpu: hostPoint.cpu,
      mem: { current: hostPoint.mem_used, total: hostPoint.mem_total },
      swap: { current: hostPoint.swap_used, total: hostPoint.swap_total },
      disk: { current: hostPoint.disk_used, total: hostPoint.disk_total },
      uptime: 86_400 * 21,
      loads: [hostPoint.load1, hostPoint.load5, hostPoint.load15],
      tcp_count: hostPoint.tcp_count,
      udp_count: hostPoint.udp_count,
      net_io: { up: hostPoint.up, down: hostPoint.down },
      net_traffic: { sent: hostPoint.sent, recv: hostPoint.recv },
    },
  });
  for (const node of NODES) {
    let status = null;
    if (node._def.offline) status = null;
    else if (node._def.stale) {
      status = liveStatus(node, now - 12 * 60_000);
      status.time = now - 12 * 60_000;
    } else status = liveStatus(node, now);
    results.push({ node: strip(node), status });
  }
  return { current_time: now, version: "1.3.0", results };
}

/** One node's last report, as node.status would return it. */
export function nodeStatus(nodeId, now = Date.now()) {
  const found = systemStatus(now).results.find((r) => r.node.id === nodeId);
  return found ? found.status : null;
}

// ── access log ───────────────────────────────────────────────────────────────

const TRACKER_HOSTS = [
  ["www.googletagmanager.com", "analytics"],
  ["www.google-analytics.com", "analytics"],
  ["app-measurement.com", "analytics"],
  ["googleads.g.doubleclick.net", "ads"],
  ["pagead2.googlesyndication.com", "ads"],
  ["o30969.ingest.us.sentry.io", "telemetry"],
  ["ms4.applvn.com", "ads"],
  ["beacons.gvt2.com", "analytics"],
  ["webview.unityads.unity3d.com", "ads"],
  ["api.adjust.com", "attribution"],
  ["app.appsflyer.com", "attribution"],
  ["crashlytics.com", "telemetry"],
  ["analytics.twitter.com", "analytics"],
  ["otheve.beacon.qq.com", "blocklist"],
];

const NORMAL_HOSTS = [
  "github.com", "api.github.com", "chatgpt.com", "www.youtube.com", "i.ytimg.com",
  "pbs.twimg.com", "www.google.com", "mail.google.com", "docs.google.com", "www.baidu.com",
  "wx.qq.com", "persistent.oaistatic.com", "cdn.jsdelivr.net", "registry.npmjs.org",
  "api.openai.com", "www.figma.com", "web.telegram.org", "internal-api-drive-stream.feishu.cn",
  "www.microsoft.com", "steamcommunity.com",
];

const USERS = Array.from({ length: 320 }, (_, i) => {
  const r = (k) => rnd(`user:${i}:${k}`);
  const heavy = r("heavy") < 0.1;
  return {
    id: 22000 + i * 7 + Math.floor(r("id") * 5),
    ip: `106.${1 + Math.floor(r("a") * 250)}.${1 + Math.floor(r("b") * 250)}.${1 + Math.floor(r("c") * 250)}`,
    home: pick(NODES.filter((n) => !n._def.offline), r("home")).id,
    weight: heavy ? 3 + r("w") * 4 : 0.6 + r("w") * 1.6,
    trackerBias: heavy && r("tb") < 0.55 ? 0.45 + r("t2") * 0.4 : r("t3") * 0.12,
  };
});

const USER_BY_ID = new Map(USERS.map((u) => [u.id, u]));

function weightedNode(r) {
  const live = NODES.filter((n) => !n._def.offline);
  const total = live.reduce((s, n) => s + n._def.weight, 0);
  let cursor = r * total;
  for (const n of live) {
    cursor -= n._def.weight;
    if (cursor <= 0) return n;
  }
  return live[0];
}

function makeRow(bucket, index) {
  const k = (s) => rnd(`c:${bucket}:${index}:${s}`);
  const user = USERS[Math.floor(k("u0") * USERS.length)];
  const isTracker = k("t") < user.trackerBias;
  const [host] = isTracker ? pick(TRACKER_HOSTS, k("th")) : [pick(NORMAL_HOSTS, k("nh"))];
  const node = k("n") < 0.72 ? (NODE_BY_ID.get(user.home) ?? weightedNode(k("n2"))) : weightedNode(k("n3"));
  const inst = (INSTANCES_BY_NODE.get(node.id) ?? INSTANCES)[0];
  const start = bucket + Math.floor(k("s") * 58_000);
  const dur = isTracker ? 800 + Math.floor(k("d") * 8_000) : 1_500 + Math.floor(k("d") * 240_000);
  const base = isTracker ? 90_000 : 420_000;
  const down = Math.floor(base * user.weight * (0.3 + k("w") * 3));
  // Client uploads are a visible share of traffic in real VPN logs.
  const up = Math.floor(down * (0.06 + k("u2") * 0.3));
  return {
    site: "",
    start_time: start,
    end_time: start + dur,
    finished: k("f") < 0.82,
    network: k("net") < 0.93 ? "tcp" : "udp",
    node_id: inst.sogaId,
    user_id: user.id,
    user_ip: user.ip,
    host,
    dest_ip: `104.${1 + Math.floor(k("x") * 250)}.${1 + Math.floor(k("y") * 250)}.${1 + Math.floor(k("z") * 250)}`,
    dest_port: k("p") < 0.86 ? 443 : k("p2") < 0.5 ? 80 : 8443,
    up,
    down,
  };
}

function rowsFor(from, to) {
  const out = [];
  const first = Math.floor(from / 60_000) * 60_000;
  for (let bucket = first; bucket < to; bucket += 60_000) {
    const r = rnd(`count:${bucket}`);
    const count = Math.round(9 + 9 * diurnal(bucket) + r * 6);
    for (let j = 0; j < count; j++) out.push(makeRow(bucket, j));
  }
  return out.filter((row) => row.start_time >= from && row.start_time < to);
}

function sortValue(row, key) {
  if (key === "duration") return row.end_time - row.start_time;
  if (key === "traffic") return row.up + row.down;
  return row[key] ?? 0;
}

export function accessQuery(args = {}) {
  const now = Date.now();
  const from = Number(args.start_from ?? now - 3600_000);
  const to = Math.min(Number(args.start_to ?? now), now);
  const pageSize = Number(args.page_size ?? 50);
  if (!(to > from)) throw toolError("invalid_argument", "start_to 必须晚于 start_from");
  if (to - from > 24 * 3600_000) throw toolError("invalid_argument", "时间跨度不能超过 24 小时");
  if (pageSize < 1 || pageSize > 200) throw toolError("invalid_argument", "page_size 取值 1-200");
  const page = Math.max(1, Number(args.page ?? 1));

  let rows = rowsFor(from, to);
  if (args.host) {
    const needle = String(args.host).toLowerCase();
    const mode = args.host_mode ?? "contains";
    rows = rows.filter((r) => {
      const host = r.host.toLowerCase();
      return mode === "exact" ? host === needle : mode === "suffix" ? host === needle || host.endsWith(`.${needle}`) : host.includes(needle);
    });
  }
  if (Array.isArray(args.networks) && args.networks.length) {
    const set = new Set(args.networks);
    rows = rows.filter((r) => set.has(r.network));
  }
  if (Array.isArray(args.dest_ports) && args.dest_ports.length) {
    const set = new Set(args.dest_ports.map(Number));
    rows = rows.filter((r) => set.has(r.dest_port));
  }
  if (Array.isArray(args.user_ids) && args.user_ids.length) {
    const set = new Set(args.user_ids.map(Number));
    rows = rows.filter((r) => set.has(r.user_id));
  }
  if (args.user_ip) rows = rows.filter((r) => r.user_ip.startsWith(String(args.user_ip)));
  if (args.min_down != null) rows = rows.filter((r) => r.down >= Number(args.min_down));
  if (Array.isArray(args.node_ids) && args.node_ids.length) {
    const set = new Set(args.node_ids.map(Number));
    rows = rows.filter((r) => set.has(r.node_id));
  }

  let up = 0;
  let down = 0;
  for (const r of rows) {
    up += r.up;
    down += r.down;
  }
  const sort = ["start_time", "end_time", "duration", "up", "down", "traffic"].includes(args.sort) ? args.sort : "start_time";
  const desc = args.desc !== false;
  rows.sort((a, b) => (desc ? sortValue(b, sort) - sortValue(a, sort) : sortValue(a, sort) - sortValue(b, sort)));
  const list = rows.slice((page - 1) * pageSize, page * pageSize);
  return { total: rows.length, up, down, list };
}

export function toolError(code, message) {
  return Object.assign(new Error(message), { code });
}

/** Panels expose an aggregate hourly summary; the demo reuses the same shape. */
export function accessSummary(args = {}) {
  const res = accessQuery({ ...args, page: 1, page_size: 1 });
  return { total: res.total, up: res.up, down: res.down, list: [] };
}

export function lookupUser(id) {
  return USER_BY_ID.get(id) ?? null;
}

export { SOGA_TO_INSTANCE };
