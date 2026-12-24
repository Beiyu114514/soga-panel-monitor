import { getInventory } from "@/lib/server/inventory";
import { jsonError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return jsonOk(await getInventory());
  } catch (err) {
    return jsonError(err);
  }
}
