import { getNodesList } from "@/lib/server/nodes";
import { isFresh, jsonError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const data = await getNodesList({ fresh: isFresh(req) });
    return jsonOk(data);
  } catch (err) {
    return jsonError(err);
  }
}
