import { getFleetStatus } from "@/lib/server/status";
import { isFresh, jsonError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const data = await getFleetStatus({ fresh: isFresh(req) });
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}
