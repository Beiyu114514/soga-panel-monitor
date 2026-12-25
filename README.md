# soga 监控面板

基于 **soga-panel MCP** 的只读 Web 监控台，带本地 SQLite 历史库与“态势感知”风险视图。界面使用 [shadcn/ui](https://ui.shadcn.com)，框架为 Next.js App Router。

> 浏览器永远不接触 MCP token。所有 MCP 调用都发生在服务端 BFF，并限制在只读工具白名单内。
> 访问密码只保存在服务端环境变量中，不写入 SQLite、不进入日志，也不会通过任何 API 返回给浏览器。

## 功能

- **总览**：在线/离线节点、运行实例、全网吞吐、近 1 小时访问量、24h 吞吐趋势、Top 节点、需要关注的节点/实例。
- **态势感知**（新）：基于本地 3 天历史采样，按用户（UID）聚合追踪/广告域名命中、连接规模、域名分散度与上行占比，输出 0–100 核查评分、判断原因、连接次数与代表域名；支持 1h / 6h / 24h / 3d 窗口、评分门槛、用户/IP/域名搜索、用户详情抽屉、追踪域名排行与趋势图。
- **节点**：搜索、状态筛选、异常优先排序；节点详情包含 1h/6h/24h/7d 历史指标小图（CPU、内存/磁盘、网络、连接数）、实例列表、该节点近 1 小时访问汇总。
- **访问分析**：15m/1h/6h/24h 实时窗口 + **3 天（本地 SQLite 历史库）**；按节点、主机（包含/后缀/精确）、协议、端口、用户、客户端 IP 前缀、最小下行筛选；实时窗口展示完整匹配汇总、样本排行、服务端分页与连接详情抽屉；3 天窗口展示 MCP 精确总量趋势、本地采样排行与样本明细。实时查询失败（如面板 ClickHouse 连接池繁忙）时自动回退到本地历史样本并提示。
- **资源清单**：配置、证书、版本、Docker 服务、节点分组；配置密钥字段服务端脱敏后才会返回浏览器。
- **设置**：**MCP 服务器地址与认证密钥（服务端加密保存，优先于环境变量，可测试连接/一键回退）**、MCP 健康状态与来源标记、只读工具清单、本地历史库/采集器状态与手动采集、公开域名库状态、自动刷新间隔、告警阈值、时间/单位/采样口径说明。
- **明暗主题**、⌘K 命令面板、暂停/手动刷新、缓存降级提示。

## 技术栈

- Next.js 16（App Router、Node runtime、Turbopack、`instrumentation.ts` 启动采集器）
- React 19 + TypeScript
- shadcn/ui（Radix 预设）+ Tailwind CSS v4
- shadcn Chart（Recharts 3）
- TanStack Query（轮询、保留旧数据、暂停标签页刷新）
- Zod（MCP 返回值校验）
- `@modelcontextprotocol/sdk`（Streamable HTTP）
- SQLite：Node 24 内置 `node:sqlite`（WAL 模式，无原生编译依赖、无额外进程）
- Vitest（纯函数与 schema 单元测试）

## 快速开始

```bash
npm install
cp .env.example .env.local   # 填入 SOGA_MCP_URL / SOGA_MCP_TOKEN
npm run dev                  # http://localhost:3000
```

生产构建：

```bash
npm run build
npm start
```

首次启动会自动创建 `data/soga-monitor.db`，加载 `data/public-domains.txt`（约 41.9 万个公开追踪/广告/恶意/诈骗域名）并补齐最近 6 分钟的访问记录样本；之后每分钟采集 1 次，保留 72 小时。

### 演示环境（无需真实面板）

```bash
npm run build
node scripts/demo/start-demo.mjs            # 本地 http://127.0.0.1:3300 + trycloudflare 公网链接
node scripts/demo/start-demo.mjs --seed     # 重建 72 小时合成历史
```

演示实例自带一个模拟的 soga-panel MCP（`scripts/demo/mock-mcp.mjs`，Streamable HTTP，暴露同样的 15 个只读工具），所有节点、指标与访问记录都由 `scripts/demo/mock-data.mjs` 确定性生成；它使用独立的 `.demo/` 目录（环境文件、SQLite、密钥）并设置 `DEMO_MODE=1`：

- 页面顶部显示“演示环境 · 合成数据”提示，可关闭（仅本浏览器）。
- 设置页的 MCP 地址/密钥表单只读，`POST /api/settings/mcp` 与 `POST /api/collector/run` 返回 403，避免演示站被用来探测内网或改写配置。
- 随机生成的演示认证密钥只写入 `.demo/demo.env`（0600），不会进入仓库（`.gitignore` 已忽略）。
- `--no-tunnel` 可只在本机运行；公网链接由 `cloudflared` quick tunnel 生成，进程退出即失效。

### 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `SOGA_MCP_URL` | 是* | soga-panel MCP 端点，例如 `http://panel:28495/mcp`。* 若在设置页保存了端点则可省略 |
| `SOGA_MCP_TOKEN` | 是* | `Authorization` 头；可带或不带 `Bearer ` 前缀，仅服务端使用。* 若在设置页保存了密钥则可省略 |
| `DASHBOARD_PASSWORD` | 否 | 设置后启用密码登录；留空表示不启用。仅存于 env，不写入数据库、不返回浏览器 |
| `AUTH_SECRET` | 否 | 会话 Cookie 的 HMAC 签名密钥；默认由 `DASHBOARD_PASSWORD` 派生 |
| `FORCE_HTTPS` | 否 | 上游终止 TLS 但缺少 `X-Forwarded-Proto` 时设为 `1`，让 Cookie 带 Secure |
| `TRUST_PROXY_HOPS` | 否 | 登录限速可信反向代理层数；默认 `0`（直连模式，忽略 `X-Forwarded-For` / `X-Real-IP` 防伪造绕过），单层反代设为 `1` |
| `NEXT_PUBLIC_TZ` | 否 | 展示时区，默认 `Asia/Shanghai` |
| `SOGA_DB_PATH` | 否 | SQLite 文件路径，默认 `./data/soga-monitor.db`；Docker 镜像为 `/data/soga-monitor.db` |
| `SOGA_TRACKER_LIST` | 否 | 公开域名库文件，默认 `./data/public-domains.txt`；Docker 镜像为持久化卷 `/data/public-domains.txt` |
| `SOGA_TRACKER_SEED` | 否 | 仅当 `SOGA_TRACKER_LIST` 尚不存在时用于初始化的种子文件；Docker 镜像默认 `/app/trackers/public-domains.txt` |
| `COLLECTOR_ENABLED` | 否 | 设为 `0` 关闭后台采集（页面仍可读取已有历史） |
| `COLLECTOR_INTERVAL_SEC` | 否 | 采集目标周期，默认 `60`（秒） |
| `HISTORY_RETENTION_HOURS` | 否 | 样本与分钟汇总保留时长，默认 `72`（3 天） |
| `COLLECTOR_INITIAL_BACKFILL_MIN` | 否 | 首次启动补齐的已完成分钟数，默认 `6`；设为 `0` 关闭 |
| `COLLECTOR_CATCHUP_MIN` | 否 | 每次调度最多回补的缺失分钟数，默认 `3` |
| `SOGA_DB_DISABLED` | 否 | 设为 `1` 完全不启用本地 SQLite（仅实时模式） |

**MCP 端点优先级**：设置页保存的值 > `SOGA_MCP_URL` / `SOGA_MCP_TOKEN` > 未配置。设置页保存的认证密钥使用 AES-256-GCM 加密后写入本地 SQLite，密钥文件为数据库同目录的 `.mcp-key`（0600，已加入 `.gitignore` / `.dockerignore`）；接口只返回“是否已配置”，从不回显明文。**跨源密钥保护**：仅当目标地址与已有配置完全同源（协议、主机、端口一致）时，保存或测试连接（probe）才允许留空沿用已有密钥；更换服务器源时必须显式提供新密钥，不会把旧密钥发送到新地址。若 `.mcp-key` 无法持久化会直接报错，避免写入不可解密密文。保存或清除设置后服务端会断开旧 MCP 连接、清空缓存并重置采集器退避，用新配置重连。备份/迁移 SQLite 时请一并保留 `.mcp-key`。

**安全建议**：生产环境放在 HTTPS 反向代理之后；优先使用现有 SSO（把密码留空、由代理鉴权），或设置强 `DASHBOARD_PASSWORD`。登录接口按 IP 限速（10 次 / 10 分钟），默认 `TRUST_PROXY_HOPS=0` 不信任客户端转发头，反代场景请按实际代理层数设置 `TRUST_PROXY_HOPS`（如单层 Nginx/Caddy 设为 `1`）。所有写接口（`/api/settings/mcp`、`/api/auth/*`、`/api/collector/run`、`/api/refresh`）均校验 `Sec-Fetch-Site` / `Origin` 与 `Content-Type`，拦截跨站及 `no-cors` 表单/纯文本请求。会话为 HttpOnly + SameSite=Lax + HMAC 签名，7 天过期；密码采用定长 HMAC-SHA256 摘要做常量时间比对，仅在服务端 env 中读取，不落库、不打日志、不通过 API/页面返回，界面只显示“是否已启用”。

### Docker

```bash
docker compose up -d --build
```

镜像使用 Next.js standalone 输出，单容器运行。`docker-compose.yml` 读取 `.env.local`，端口 `3000`，命名卷 `soga-data` 挂载到 `/data`（SQLite 历史库与 WAL 文件），公开域名库烘焙在镜像的 `/app/trackers/public-domains.txt`，重建容器不会丢失历史。若改用宿主机目录挂载 `/data`，请确保该目录对容器内 `app` 用户可写（例如 `chown -R 1000:1000 ./data` 或使用命名卷）。

## 架构

```
浏览器 ── /api/* ──► Next.js BFF ──只读工具白名单──► soga-panel MCP
   │                     │                              ▲
   └── React Query 轮询   ├── 内存 TTL 缓存 / 单飞        │ 每分钟 1 次采样 + 精确总量
                         │                              │
                         ├── SQLite（node:sqlite, WAL）◄─ instrumentation.ts 采集器
                         │      samples / totals / cycles / tracker_domains
                         └── /api/awareness、/api/access?range=3d、/api/storage
```

- **服务端 MCP 客户端**：懒连接、断线重连、25s 超时、`busy` 指数退避（最多 3 次）、访问日志查询串行化（面板对并发很敏感）。
- **缓存**：`system.status` 30s、实例列表 60s、配置/证书/版本 300s、访问汇总 90s、访问查询 40–60s；组合查询（全网趋势、节点指标）另有 45–55s 的 memo，并做 in-flight 去重。侧边栏、顶栏与命令面板仅轮询轻量的 `/api/status`（单次缓存 `system.status`），非总览页不触发全节点指标与访问日志聚合。
- **降级**：MCP 返回错误时，如有上一次成功值则以 `stale` 标记返回；实时访问查询失败时，若本地历史有数据则回退到 SQLite 样本并在页面提示；采集失败按 1m → 2m → 4m → 8m → 15m 退避并记录在设置页。
- **密钥**：`SOGA_MCP_TOKEN`（或设置页保存的密钥）只在服务端使用，且不允许跨源复用；日志与浏览器都拿不到。设置页密钥加密后存于 SQLite，接口仅返回是否已配置；配置中的 `soga_key` / `webapi_key` / `password` / `token` / `*_pass` / `*_dsn` / `*_cookie` 及内嵌 URL 凭据（`://user:pass@`）在服务端脱敏为 `••••••••`。SSH 凭据、证书私钥及 Stack 附加字段不进入 DTO。访问密码同样只在服务端 env 中做定长 HMAC 常量时间比较，不写入 SQLite。

### 本地历史库与采集器（SQLite）

为什么是“采样 + 分钟汇总”，而不是全量落库：

- 面板访问日志量约 **40 万条连接/小时**（3 天约 3000 万条）。MCP `access_log.query` 单页最多 **200 条**、单次查询 `page × page_size ≤ 2000`、时间跨度 ≤ 24h，且面板的 ClickHouse 连接池是共享的（并发/高频调用会 `busy` 或 `acquire conn timeout`）。通过 MCP 无法全量导出 3 天数据。
- 采集器每 60 秒只调用 **1 次** `access_log.query`：取上一个完整分钟的 200 条样本（按分钟奇偶交替 `down` 降序 / `start_time` 降序），同时把该响应里的 `total/up/down`（对整分钟精确）写入 `totals`。这是 1 次/分钟的轻量负载。
- SQLite 采用 WAL，写入 1 次/分钟；每窗口最多 200 行，3 天约 ≤86 万行样本，加索引后约 150–300 MB。查询走索引 + 20s 服务端 memo，适合单实例内部工具。
- 保留 72 小时（可配）；每次成功采集后按需清理过期数据并执行被动 WAL checkpoint。

表结构（`src/lib/server/schema.ts`）：

| 表 | 说明 |
| --- | --- |
| `samples` | 采样连接明细（时间、节点、用户、IP、主机、目标、端口、协议、上下行、`tracker`/`category`）；唯一键去重 |
| `totals` | 每个已采集分钟的 MCP 精确 `total/up/down` |
| `cycles` | 每个分钟窗口的采集结果（成功/失败、行数、延迟、错误） |
| `tracker_domains` | 公开追踪/广告/恶意域名库（文件变更时自动重新载入） |
| `meta` / `collector_state` | 域名库版本、清理时间、采集器状态与退避 |

**采样口径**：

- 实时访问页（15m–24h）仍以 MCP 为准：无筛选的汇总 `total/up/down` 覆盖完整匹配集合；主机/节点排行是前 200 条下行样本。
- 访问分析“3 天（历史库）”：无筛选时汇总与趋势使用 `totals` 精确总量（并标注覆盖分钟数）；筛选后的汇总、排行与明细来自 `samples` 采样。
- 态势感知：全部用户/域名/连接次数均为采样口径；每行显示采样连接数、追踪命中数与占比，不冒充全量。面板恢复后采集器会自动补齐；页面会提示历史自何时开始累积与覆盖比例。

**态势感知评分模型**（0–100，`src/lib/shared/risk.ts`）：

| 维度 | 上限 | 说明 |
| --- | --- | --- |
| 高风险连接量 | 35 | `8 + 12 × log10(1 + malware/phishing/fraud/scam/gambling 采样连接数)`，封顶 35 |
| 高风险域名数 | 20 | 每个不同高风险域名 5 分，封顶 20（按 `malware` / `phishing` / `fraud` / `scam` / `gambling` 类别去重统计） |
| 高风险占比 | 20 | 高风险连接 / 采样连接 × 20 |
| 高风险类别 | 5 | 命中 `malware` / `phishing` / `fraud` / `scam` / `gambling` 类别 |
| 公开库连接量 | 7 | 非高风险公开库连接：`2 + 3 × log10(1 + 连接数)`，封顶 7 |
| 公开库域名数 | 3 | 每个不同非高风险公开库域名 1 分，封顶 3 |
| 连接量 | 5 | `1.25 × log10(1 + 采样连接数)`，封顶 5 |
| 域名分散度 | 3 | 不同主机数 / 10，封顶 3 |
| 上行异常 | 2 | 上行 > 下行且上行 > 1 MiB |
| 行为高风险 | 40 | 按窗口采样命中以下任一类累计（封顶 40）：BT/PT 高分（评分 ≥70 且采样 ≥10 次、上行 ≥10 MiB、上行占比 ≥35%，见下）、大量连接（窗口内 ≥100 次采样）、疑似端口扫描（近 10 分钟 ≥12 个不同目标端口且 ≥12 次采样）、疑似 IP 扫描（近 10 分钟 ≥25 个不同目标 IP 且 ≥25 次采样） |

没有追踪命中或行为高风险命中时非追踪类维度不计分（正常用户为 0）。高风险域名类别权重合计 80 分，普通公开域名库（广告/统计等）最多 10 分，避免高流量广告追踪盖过反诈/钓鱼/恶意软件命中；行为高风险 4 类（BT/PT 高分、大量连接、疑似端口扫描、疑似 IP 扫描）独立计分，总分封顶 100。**BT/PT 评分**由采样连接数（≤40）、上行占比（≥50% 加 40 / ≥35% 加 25 / ≥20% 加 10）和上行量（≥100 MiB 加 20 / ≥10 MiB 加 10）组成；扫描规则仅看所选范围末尾 10 分钟，避免把 24 小时/3 天窗口内正常 CDN 多 IP 访问误判为扫描。风险等级：≥80 严重、≥55 高风险、≥30 中风险、>0 低风险。**10 分钟最高分**是对最近 1 小时内每个 10 分钟滚动窗口重新计算评分的最大值（域名/主机去重数用分钟级最大值近似）；最近 10 分钟追踪域名 ≥3、追踪采样连接 ≥50、10 分钟最高分 ≥80 或命中行为高风险类别时标记“优先核查”。

**公开域名库**：`data/public-domains.txt` 由 [StevenBlack/hosts](https://github.com/StevenBlack/hosts)（MIT，合并公开广告/追踪/恶意 hosts 列表）与 [romainmarcoux/malicious-domains](https://github.com/romainmarcoux/malicious-domains)（MIT）、[phishdestroy/destroylist](https://github.com/phishdestroy/destroylist) Primary Live（MIT）、[GlobalAntiScamOrg-blocklist](https://github.com/elliotwutingfeng/GlobalAntiScamOrg-blocklist)（BSD-3-Clause）、[ShadowWhisperer/BlockLists](https://github.com/ShadowWhisperer/BlockLists)（Unlicense）合并生成，并追加内置的常见追踪/统计/归因/遥测域名与归类（`src/lib/server/tracker-categories.ts`）。金融诈骗、诈骗、钓鱼、恶意软件、赌博域名分别支持 `fraud`、`scam`、`phishing`、`malware`、`gambling` 类别，均计入高风险；其中 `fraud` 进一步包含 romainmarcoux 的银行/PayPal 钓鱼子源与 ShadowWhisperer Cryptocurrency，`malware` 包含 Necurs DGA（SEC-1275-1）。卡组织/3DS 验证域名支持 `card3ds` 类别（内置卡组织与 3DS/ACS 服务商域名 + cloudipsp 银行 ACS 列表），仅作命中标记、不计入高风险评分。采用后缀匹配。追加自定义域名（支持 `domain,category` 或 hosts 格式）后，下次请求会自动重新载入；也可用 `SOGA_TRACKER_LIST` 指向其他文件。

**定时同步**：设置 → 域名库同步 可配置定时拉取（默认开启，每 24 小时；可切换到 6 / 12 / 24 / 72 小时并单独勾选来源）。服务端拉取后按纯域名 / hosts / Adblock / CSV / JSON 格式转换、统一小写与 Punycode、按来源顺序去重（`malware` 与银行/PayPal 金融诈骗子源优先），原子写回 `SOGA_TRACKER_LIST` 指向的文件，保留基础/本地条目及拉取失败来源的旧条目，随后自动重新载入 SQLite。可选来源包含 Necurs DGA（SEC-1275-1，默认启用）、The Blocklist Project Gambling（默认启用）、HaGeZi Gambling（可选，体积较大）、内置卡组织/3DS 规则（默认启用）、cloudipsp 银行 3DS ACS（CSV，默认启用）及原有反诈/钓鱼/恶意来源；同步成员表 `domain_sync_members` 保留域名到来源的归属。已有部署保存过的 `sourceIds` 不会自动追加新来源，需在设置页手动勾选后同步。同步设置、状态与来源归属保存在本地 SQLite；演示环境只读。

### 数据口径（重要）

1. **节点状态**来自 `system.status`，面板每 60 秒接受客户端上报；服务端缓存 30 秒，页面默认 30 秒轮询。
2. **历史指标**来自 `node.metrics`：1h/6h 为 1 分钟粒度，24h 为 5 分钟，7d 为 1 小时；全网趋势是各节点速率按时间戳求和，不是累计流量相减。
3. **访问日志**来自 `access_log.query`，单次跨度 ≤ 24 小时，`page_size ≤ 200`，`page × page_size ≤ 2000`，服务端单次查询 ≤ 10 秒。因此：
   - 实时窗口汇总条（连接数/上行/下行）的 `total/up/down` 是**完整匹配集合**；
   - 实时连接明细最多翻看前 2000 条；
   - 实时主机/节点排行取“按单条连接下行排序的前 200 条”作为样本，页面已明确标注，不会冒充全量排行；
   - 需要在主机维度取精确总量时，用主机筛选再查询一次（返回该主机的完整汇总）。
4. **本地历史**：见上一节。3 天窗口与实时失败回退由 SQLite 提供，页面以“SQLite 历史 / 采样筛选”徽标和提示区分。
5. **node_id 映射**：访问日志里的 `node_id` 是 soga 实例内部 node_id（例如 hk a1 → 35），**不是**面板节点 ID。应用从 `instance.list` 的配置里解析 `node_id=` / `nodes=`（支持一个实例对应多个 ID），建立映射后展示面板节点名；未映射的保留 `soga#id`。
6. **时间与单位**：毫秒时间戳，展示时区默认 Asia/Shanghai；容量使用 1024 进制并标注 KiB/MiB/GiB，速率标注 `/s`。

### 只读白名单

```
system.status, node.list, node.get, node.status, node.metrics, node_group.list,
instance.list, instance.get, conf.list, conf.get, cert.list, version.list,
stack.list, stack.get, access_log.query
```

任何写工具（重启实例、更新 soga、编辑/删除配置、节点、证书、Stack 等）都不在前端或 BFF 中暴露。即使 token 有写权限，页面也没有写入口。SQLite 只由服务端采集器写入本地文件，不通过 MCP 执行任何写操作。

## 项目结构

```
src/
  app/
    (app)/                 监控台页面：总览 / 态势感知 / 节点 / 访问分析 / 资源清单 / 设置
    api/                   BFF：status、overview、awareness、nodes/[id]、access、storage、collector/run、inventory、health、refresh、auth
    login/                 密码登录页
  instrumentation.ts       服务启动时启动采集器（构建期跳过）
  components/
    shell/                 侧边栏、顶栏、命令面板、刷新控件、主题切换
    charts/                Recharts 图表、排行条、图表/表格切换
    awareness/             态势感知列表、评分徽章、趋势图
    overview/ nodes/ access/ inventory/ settings/
    shared/                状态徽章、Meter、KPI、空/错/加载态、时钟
    ui/                    shadcn/ui 生成组件
  lib/
    mcp/client.ts          MCP 连接、工具白名单、队列、缓存、错误处理
    server/
      db.ts                SQLite 连接、迁移、域名库加载与匹配
      schema.ts            DDL（纯字符串，测试/脚本可复用）
      collector.ts         每分钟采样、退避、清理、状态
      awareness.ts         态势感知聚合与评分调用
      access-history.ts    3 天历史查询（SQLite）
      request-security.ts  写接口同源校验、反代 IP 解析、安全跳转校验
      overview/ status/ node/ access/ inventory/ health/ auth/ DTO
    shared/                纯函数：格式化、健康判定、配置解析/脱敏、访问参数、风险评分、态势参数
  proxy.ts                 密码门禁（Next 16 proxy）
data/public-domains.txt    公开域名库（StevenBlack hosts + 反诈骗/钓鱼/恶意来源 + 内置归类）
tests/                     Vitest 单元测试（格式化、健康、配置、参数、风险评分、SQLite schema、安全校验）
scripts/                   契约检查、截图/交互/登录验证脚本（开发用）
```

## 命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 开发服务器 |
| `npm run build` / `npm start` | 生产构建与启动（standalone） |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript 检查 |
| `npm test` | Vitest（格式化、阈值/告警、配置解析脱敏、访问参数、风险评分、态势参数、SQLite schema） |
| `node --env-file=.env.local scripts/check-contract.mjs` | 对真实 MCP 做只读契约检查（工具白名单、字段形状、24h/分页限制、node_id 映射） |
| `node scripts/shot.mjs` / `node scripts/interact.mjs` / `node scripts/auth-test.mjs` | 本地 Playwright 截图、交互巡检与登录流程检查（开发用，需要先启动服务） |
| `POST /api/collector/run` | 手动触发采集（传 JSON 体需带 `Content-Type: application/json`，如 `{ "minutes": 5 }`，最多 30；5 秒内限一次；需登录态与同源校验） |
| `SOGA_DB_PATH=/tmp/soga-demo.db node scripts/seed-demo.mjs` | 生成 26 小时可复现的演示数据（合成，仅用于 UI 巡检；脚本会拒绝非 demo/tmp/test 路径） |

## 已知限制与后续

- **SQLite 能否满足？** 对“3 天采样历史 + 分钟精确总量 + 态势感知排行”完全满足（1 次/分钟写入、≤86 万行、150–300 MB）。如果需求变成“3 天全量连接逐条保存/精确按用户统计”，SQLite 不是合适的采集路径：MCP 的 200 条/页与 2000 条/查询上限使其无法全量导出，且 3 天约 3000 万行；应直连面板的 ClickHouse `soga` 库做只读查询，或在面板侧归档。访问层已隔离在 `src/lib/server/access-history.ts`，可替换为 ClickHouse 查询而保持 DTO 不变。
- 面板访问日志的 ClickHouse 连接池是共享且脆弱的（实测在高频探测后会出现 `acquire conn timeout`）。采集器固定 1 次/分钟并在失败时指数退避；若长时间不可用，历史会出现缺口并在页面显示覆盖比例与最近错误。
- 采样口径有偏差：`down` 降序样本偏向大流量连接，`start_time` 降序样本偏向该分钟末尾发起的连接，因此“采样连接数”不等于全量用户连接数；评分用于相对排序与线索发现，不应当作计费或审计结论。
- 访问日志没有 group-by/时间分桶接口，实时窗口没有“按小时的主机/用户趋势”；3 天视图的分桶趋势来自本地 `totals`。
- 多实例部署时 SQLite、采集器和内存缓存各自独立；若多副本同时采集，会在同一份 SQLite 上重复去重写入（唯一键去重），但会增加 MCP 调用量。当前定位为单实例内部工具。
- 一期只读。后续可加：告警确认/静默、Webhook、保存视图、CSV 导出、分组多维聚合、更完善的追踪域名库（多来源合并与自定义分类），以及受控运维动作（需二次确认、RBAC、操作审计，并开启面板对应 MCP 写开关）。

## 验证记录

- `npm test`：41 项通过（7 个文件）。
- `npm run lint`：0 错误 0 警告；`npm run typecheck`：通过。
- `npm run build`：通过；standalone 仅包含 `server.js`、`node_modules`、`package.json`、`data/public-domains.txt`，未追踪项目源码或 `.env.local`。
- 采集器实测：启动后补齐 3 个分钟窗口，之后每分钟 1 次；域名库载入 91,997 条；`/api/awareness` 与 `/api/access?range=3d` 返回 SQLite 聚合结果；生产库连续运行约 80 分钟，采集 78 个分钟窗口、15,247 条样本（早期探测造成的 ClickHouse 超时有 3 次失败并自动退避，恢复后 `lastError` 为空）。
- 已在真实 MCP 数据上验证：追踪域名命中（如 `www.googletagmanager.com` → 统计分析、`ms4.applvn.com` → 公开域名库）、评分与代表域名、3 天历史页与实时页共存。
- 降级实测：使用无效 MCP token 时，`/api/access?range=1h` 返回 200 且 `source=sqlite`，带“实时访问查询失败，已回退到本地 SQLite 历史样本”提示；`/api/overview` 返回 502（不伪造数据）。
- 交互实测：态势感知评分门槛（≥55）、UID/IP/域名搜索、用户详情抽屉、追踪域名下钻到 3 天历史、主机后缀筛选均正常；Playwright 无 console error。
- Docker 实测：镜像构建成功，命名卷挂载 `/data` 后 `store.error=null`、域名库 91,997 条、采集器写入 WAL，`HEALTHCHECK` 走 `/api/health?live=1` 返回 `healthy`（轻量探针不再触发 MCP 全量刷新）。
- 生产模式密码门禁：未登录 307/401 → 登录成功写 Cookie → 页面与 API 200；错误密码 401；密码不出现在任何 API/页面输出中。
- 截图（均为合成演示数据）：`screenshots/demo-live-overview.png`、`demo-live-nodes.png`、`demo-live-access.png`、`demo-live-awareness.png`、`demo-live-inventory.png`、`demo-live-settings.png`、`demo-live-dark-awareness.png`，以及 `screenshots/mobile/demo-*`。
