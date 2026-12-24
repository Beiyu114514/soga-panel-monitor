/**
 * Mock soga-panel MCP server for the public demo.
 *
 * Speaks the Streamable HTTP transport (stateless, JSON responses) and exposes
 * the same 15 read-only tools the dashboard is allowed to call. Every number
 * comes from scripts/demo/mock-data.mjs — nothing touches the real panel.
 *
 *   PORT=3311 MOCK_TOKEN=<random> node scripts/demo/mock-mcp.mjs
 */
import { createServer } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod/v4";
import {
  accessQuery,
  certList,
  confById,
  confList,
  groupList,
  instanceById,
  instanceList,
  metricsSeries,
  nodeById,
  nodeList,
  nodeStatus,
  stackById,
  stackList,
  systemStatus,
  toolError,
  versionList,
} from "./mock-data.mjs";

const PORT = Number(process.env.PORT ?? 3311);
const TOKEN = (process.env.MOCK_TOKEN ?? "").replace(/^Bearer\s+/i, "").trim();
if (!TOKEN) {
  console.error("MOCK_TOKEN is required");
  process.exit(2);
}

const text = (value) => ({
  structuredContent: value,
  content: [{ type: "text", text: JSON.stringify(value) }],
});

const fail = (code, message) => ({
  isError: true,
  content: [{ type: "text", text: JSON.stringify({ code, message }) }],
});

const notFound = (what, id) => fail("not_found", `${what} #${id} 不存在`);

function buildServer() {
  const server = new McpServer({ name: "soga-panel-demo", version: "1.3.0" }, { capabilities: { tools: {} } });

  server.registerTool(
    "system.status",
    { description: "面板与全部节点的最近一次上报状态", inputSchema: {} },
    async () => text(systemStatus()),
  );

  server.registerTool(
    "node.list",
    { description: "节点清单", inputSchema: {} },
    async () => text(nodeList()),
  );

  server.registerTool(
    "node.get",
    { description: "单个节点元信息", inputSchema: { id: z.number().int() } },
    async ({ id }) => {
      const node = nodeById(id);
      return node ? text(node) : notFound("节点", id);
    },
  );

  server.registerTool(
    "node.status",
    { description: "单个节点最近一次上报", inputSchema: { node_id: z.number().int() } },
    async ({ node_id }) => text({ node_id, status: nodeStatus(node_id) }),
  );

  server.registerTool(
    "node.metrics",
    {
      description: "节点历史指标",
      inputSchema: { node_id: z.number().int(), from: z.number().optional(), to: z.number().optional() },
    },
    async ({ node_id, from, to }) => {
      const now = Date.now();
      const data = metricsSeries(node_id, from ?? now - 3600_000, Math.min(to ?? now, now));
      return data ? text(data) : notFound("节点", node_id);
    },
  );

  server.registerTool("node_group.list", { description: "节点分组", inputSchema: {} }, async () => text(groupList()));

  server.registerTool(
    "instance.list",
    { description: "节点下的实例", inputSchema: { node_id: z.number().int() } },
    async ({ node_id }) => text(instanceList(node_id)),
  );

  server.registerTool(
    "instance.get",
    { description: "单个实例", inputSchema: { id: z.number().int() } },
    async ({ id }) => {
      const inst = instanceById(id);
      return inst ? text(inst) : notFound("实例", id);
    },
  );

  server.registerTool("conf.list", { description: "可复用配置", inputSchema: {} }, async () => text(confList()));

  server.registerTool(
    "conf.get",
    { description: "单个配置", inputSchema: { id: z.number().int() } },
    async ({ id }) => {
      const conf = confById(id);
      return conf ? text(conf) : notFound("配置", id);
    },
  );

  server.registerTool("cert.list", { description: "证书", inputSchema: {} }, async () => text(certList()));

  server.registerTool("version.list", { description: "soga 版本", inputSchema: {} }, async () => text(versionList()));

  server.registerTool("stack.list", { description: "Docker 服务", inputSchema: {} }, async () => text(stackList()));

  server.registerTool(
    "stack.get",
    { description: "单个 Docker 服务", inputSchema: { id: z.number().int() } },
    async ({ id }) => {
      const stack = stackById(id);
      return stack ? text(stack) : notFound("服务", id);
    },
  );

  server.registerTool(
    "access_log.query",
    {
      description: "访问记录汇总、明细与样本",
      inputSchema: {
        start_from: z.number().optional(),
        start_to: z.number().optional(),
        host: z.string().optional(),
        host_mode: z.enum(["contains", "exact", "suffix"]).optional(),
        networks: z.array(z.string()).optional(),
        dest_ports: z.array(z.number()).optional(),
        user_ids: z.array(z.number()).optional(),
        user_ip: z.string().optional(),
        min_down: z.number().optional(),
        node_ids: z.array(z.number()).optional(),
        sort: z.string().optional(),
        desc: z.boolean().optional(),
        page: z.number().optional(),
        page_size: z.number().optional(),
      },
    },
    async (args) => {
      try {
        return text(accessQuery(args));
      } catch (err) {
        return fail(err.code ?? "internal", err.message ?? String(err));
      }
    },
  );

  return server;
}

const MCP_PATH = "/mcp";

function authorized(req) {
  const header = String(req.headers.authorization ?? "");
  const got = header.replace(/^Bearer\s+/i, "").trim();
  const a = Buffer.from(got);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(toolError("invalid_argument", "请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve(undefined);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(toolError("invalid_argument", "请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

async function handle(req, res) {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, tools: 15, at: Date.now() }));
    return;
  }
  if (!req.url?.startsWith(MCP_PATH)) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
    return;
  }
  if (!authorized(req)) {
    res.writeHead(401, { "content-type": "application/json", "www-authenticate": "Bearer" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  if (req.method === "GET" || req.method === "DELETE") {
    // Stateless: no standalone SSE stream, no sessions to delete.
    res.writeHead(405, { allow: "POST", "content-type": "application/json" });
    res.end(JSON.stringify({ error: "method not allowed" }));
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST" });
    res.end();
    return;
  }

  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32600, message: err.message }, id: null }));
    return;
  }

  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (err) {
    console.error("[mock-mcp]", err);
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "internal error" }, id: null }));
    }
  }
}

const http = createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error("[mock-mcp] unhandled", err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});

http.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-mcp] listening on http://127.0.0.1:${PORT}${MCP_PATH} (sid ${randomUUID().slice(0, 8)})`);
});

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));
