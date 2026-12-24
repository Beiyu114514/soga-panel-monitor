import { accessErrorMessage, getAccess } from "@/lib/server/access";
import { parseAccessQuery } from "@/lib/shared/access-params";
import { jsonError, jsonOk } from "@/lib/server/http";
import { isSogaError } from "@/lib/mcp/client";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const query = parseAccessQuery(url.searchParams);
  try {
    const data = await getAccess(query);
    return jsonOk(data);
  } catch (err) {
    const res = jsonError(err);
    if (isSogaError(err) && err.code === "busy") {
      return jsonOk({ error: { code: "busy", message: accessErrorMessage(err) } }, { status: 503 });
    }
    return res;
  }
}
