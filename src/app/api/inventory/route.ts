import { getInventory, getInventorySummary } from "@/lib/server/inventory";
import { jsonError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const summary = new URL(req.url).searchParams.get("summary") === "1";
    return jsonOk(summary ? await getInventorySummary() : await getInventory());
  } catch (err) {
    return jsonError(err);
  }
}
