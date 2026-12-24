import { getAwareness } from "@/lib/server/awareness";
import { jsonError, jsonOk } from "@/lib/server/http";
import { parseAwarenessQuery } from "@/lib/shared/awareness-params";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const query = parseAwarenessQuery(new URL(req.url).searchParams);
    return jsonOk(getAwareness(query));
  } catch (err) {
    return jsonError(err);
  }
}
