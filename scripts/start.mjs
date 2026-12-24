// Starts the Next.js standalone server locally: prepares static assets and loads .env.local.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const standalone = path.join(root, ".next", "standalone");
if (!fs.existsSync(path.join(standalone, "server.js"))) {
  console.error("找不到 .next/standalone/server.js，请先运行 npm run build");
  process.exit(1);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Copy static assets with a small lock so several local instances can start
// at the same time without deleting each other's files mid-copy.
function syncDir(from, to, markerName) {
  if (!fs.existsSync(from)) return;
  const buildIdFile = path.join(root, ".next", "BUILD_ID");
  const buildId = fs.existsSync(buildIdFile) ? fs.readFileSync(buildIdFile, "utf8").trim() : "";
  const marker = path.join(standalone, ".next", markerName);
  try {
    if (buildId && fs.readFileSync(marker, "utf8").trim() === buildId) return;
  } catch {
    /* marker missing */
  }
  const lock = `${to}.sync-lock`;
  let locked = false;
  for (let i = 0; i < 150; i++) {
    try {
      fs.mkdirSync(lock);
      locked = true;
      break;
    } catch {
      sleep(100);
    }
  }
  if (!locked) {
    console.warn(`[start] 静态资源同步锁等待超时：${to}`);
    return;
  }
  try {
    fs.rmSync(to, { recursive: true, force: true });
    fs.cpSync(from, to, { recursive: true });
    if (buildId) fs.writeFileSync(marker, buildId);
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

syncDir(path.join(root, ".next", "static"), path.join(standalone, ".next", "static"), ".sync-static-id");
syncDir(path.join(root, "public"), path.join(standalone, "public"), ".sync-public-id");

const envFile = process.env.ENV_FILE ? path.resolve(process.env.ENV_FILE) : path.join(root, ".env.local");
const args = [];
if (fs.existsSync(envFile)) args.push(`--env-file=${envFile}`);
args.push(path.join(standalone, "server.js"));

const child = spawn(process.execPath, args, { stdio: "inherit", env: process.env });
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
