import { getAwarenessCached } from "@/lib/server/awareness";
import { getSogaNodeNames } from "@/lib/server/panel-map";
import { isFresh, jsonError, jsonOk } from "@/lib/server/http";
import { parseAwarenessQuery } from "@/lib/shared/awareness-params";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const query = parseAwarenessQuery(new URL(req.url).searchParams);
    const fresh = isFresh(req);
    const [data, nodeNames] = await Promise.all([
      getAwarenessCached(query, { fresh }),
      getSogaNodeNames({ fresh }).catch(() => ({} as Record<string, string>)),
    ]);
    return jsonOk({ ...data, nodeNames });
  } catch (err) {
    return jsonError(err);
  }
}
