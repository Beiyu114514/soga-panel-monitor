import { runCollectorNow } from "@/lib/server/collector";
import { guardMutation, jsonOk } from "@/lib/server/http";
import { isDemoMode } from "@/lib/server/demo";

export const dynamic = "force-dynamic";

const g = globalThis as unknown as { __sogaLastManualRun?: number };

export async function POST(req: Request) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  if (isDemoMode()) {
    return jsonOk({ ok: false, collected: 0, failed: 0, note: "演示环境为只读，采集器由服务端调度", nextRunAt: 0 }, { status: 403 });
  }
  const now = Date.now();
  if (g.__sogaLastManualRun && now - g.__sogaLastManualRun < 5_000) {
    return jsonOk({ ok: false, collected: 0, failed: 0, note: "操作过于频繁，请 5 秒后再试", nextRunAt: 0 });
  }
  g.__sogaLastManualRun = now;
  let minutes = 5;
  try {
    const body = (await req.json()) as { minutes?: unknown };
    const m = Number(body?.minutes);
    if (Number.isFinite(m)) minutes = Math.max(1, Math.min(30, Math.floor(m)));
  } catch {
    /* empty body */
  }
  try {
    const result = await runCollectorNow({ minutes });
    return jsonOk(result);
  } catch (err) {
    return jsonOk({ ok: false, collected: 0, failed: 0, note: err instanceof Error ? err.message : String(err), nextRunAt: 0 }, { status: 200 });
  }
}
