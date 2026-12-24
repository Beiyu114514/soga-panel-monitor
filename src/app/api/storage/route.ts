import { getMeta, storeInfo, storeEnabled } from "@/lib/server/db";
import { collectorStatus } from "@/lib/server/collector";
import { jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  let trackerSource: string | null = null;
  try {
    if (storeEnabled()) trackerSource = getMeta("tracker_source");
  } catch {
    trackerSource = null;
  }
  return jsonOk({
    generatedAt: Date.now(),
    store: storeInfo(),
    collector: collectorStatus(),
    tracker: { source: trackerSource },
  });
}
