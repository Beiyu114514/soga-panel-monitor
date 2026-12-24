import { getNodeDetail, parseRange } from "@/lib/server/node";
import { isFresh, jsonError, jsonOk } from "@/lib/server/http";
import { SogaToolError } from "@/lib/mcp/client";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const nodeId = Number(id);
  if (!Number.isInteger(nodeId) || nodeId <= 0) {
    return jsonError(new SogaToolError("invalid_argument", "节点 ID 不合法"));
  }
  const url = new URL(req.url);
  try {
    const data = await getNodeDetail(nodeId, parseRange(url.searchParams.get("range")), isFresh(req));
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}
