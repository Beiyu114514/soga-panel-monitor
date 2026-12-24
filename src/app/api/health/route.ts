import { getHealth } from "@/lib/server/health";
import { jsonOk } from "@/lib/server/http";
import { isAuthEnabled } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // Light liveness probe for Docker: no MCP fan-out, no database work.
  if (new URL(req.url).searchParams.get("live") === "1") {
    return jsonOk({ ok: true, at: Date.now(), authEnabled: isAuthEnabled() });
  }
  return jsonOk(await getHealth());
}
