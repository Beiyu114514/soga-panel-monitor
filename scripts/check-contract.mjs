// Live MCP contract check (read-only). Usage: node --env-file=.env.local scripts/check-contract.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.SOGA_MCP_URL;
const rawToken = process.env.SOGA_MCP_TOKEN;
if (!url || !rawToken) {
  console.error("SOGA_MCP_URL / SOGA_MCP_TOKEN missing (run with --env-file=.env.local)");
  process.exit(2);
}
const token = /^Bearer\s/i.test(rawToken) ? rawToken : `Bearer ${rawToken}`;

const READ_TOOLS = [
  "system.status", "node.list", "node.get", "node.status", "node.metrics",
  "node_group.list", "instance.list", "instance.get", "conf.list", "conf.get",
  "cert.list", "version.list", "stack.list", "stack.get", "access_log.query",
];

function parseIds(config) {
  const ids = new Set();
  for (const line of String(config || "").split(/\r?\n/)) {
    const m = /^\s*(?:node_id|nodes)\s*=\s*(.+)$/.exec(line);
    if (!m) continue;
    for (const raw of m[1].split(/[;,\s]+/)) {
      const t = raw.replace(/^[a-zA-Z0-9_-]+:/, "").trim();
      if (/^\d+$/.test(t)) ids.add(Number(t));
    }
  }
  return [...ids];
}

const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: token } } });
const client = new Client({ name: "soga-monitor-contract", version: "1.0.0" });
await client.connect(transport);
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content?.find((c) => c.type === "text")?.text ?? "";
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { isError: !!r.isError, body };
};
const checks = [];
const check = (name, ok, detail = "") => { checks.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`); };

const tools = (await client.listTools()).tools.map((t) => t.name);
const missing = READ_TOOLS.filter((t) => !tools.includes(t));
check("read-only whitelist present on server", missing.length === 0, `${READ_TOOLS.length} tools, missing: ${missing.join(",") || "none"}`);

const st = await call("system.status");
const results = st.body.results || [];
const remote = results.filter((r) => r.node.id !== 0);
const online = remote.filter((r) => r.status);
check("system.status shape", Array.isArray(results) && typeof st.body.current_time === "number", `${remote.length} remote nodes, ${online.length} reporting, panel v${st.body.version}`);

const nl = await call("node.list");
check("node.list agrees with system.status", (nl.body.list || []).length === remote.length, `${(nl.body.list || []).length} nodes`);

const sogaToPanel = new Map();
let instanceCount = 0;
for (const r of remote) {
  const node = r.node;
  const il = await call("instance.list", { node_id: node.id });
  for (const inst of il.body.list || []) {
    instanceCount++;
    for (const sid of parseIds(inst.config)) sogaToPanel.set(sid, { nodeId: node.id, nodeName: node.name });
  }
}
check("soga node_id mapping built from instance configs", sogaToPanel.size > 0, `${instanceCount} instances, ${sogaToPanel.size} soga node ids`);

const now = Date.now();
const al = await call("access_log.query", { start_from: now - 3600e3, start_to: now, page: 1, page_size: 5, sort: "down", desc: true });
const rows = al.body.list || [];
check("access_log.query returns totals and rows", !al.isError && typeof al.body.total === "number" && rows.length > 0, `total=${al.body.total}, rows=${rows.length}`);
const unmapped = rows.filter((r) => !sogaToPanel.has(r.node_id));
check("access log node_ids map to panel nodes", unmapped.length === 0, unmapped.length ? `unmapped: ${[...new Set(unmapped.map((r) => r.node_id))].join(",")}` : `sample node_ids mapped: ${[...new Set(rows.map((r) => r.node_id))].join(",")}`);

const bad = await call("access_log.query", { start_from: now - 30 * 3600e3 });
check("24h window limit enforced by MCP", bad.isError && bad.body.code === "invalid_argument", `code=${bad.body.code}`);
const tooBig = await call("access_log.query", { page_size: 500 });
check("page_size limit enforced by MCP", tooBig.isError && tooBig.body.code === "invalid_argument", `code=${tooBig.body.code}`);

await new Promise((r) => setTimeout(r, 1500));
const nm = await call("node.metrics", { node_id: remote.find((r) => r.status)?.node.id ?? 1, from: now - 3600e3, to: now });
check("node.metrics returns history", !nm.isError && Array.isArray(nm.body.list) && nm.body.list.length > 0, `level=${nm.body.level}, points=${nm.body.list?.length}`);

await client.close();
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
