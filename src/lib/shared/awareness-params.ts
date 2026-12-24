import type { AwarenessRangeKey } from "@/lib/shared/dto";

export type AwarenessQuery = {
  range: AwarenessRangeKey;
  limit: number;
  search: string;
  minScore: number;
};

const RANGES: AwarenessRangeKey[] = ["1h", "6h", "24h", "3d"];

export function parseAwarenessQuery(sp: URLSearchParams): AwarenessQuery {
  const rawRange = sp.get("range") ?? "1h";
  const range = (RANGES as string[]).includes(rawRange) ? (rawRange as AwarenessRangeKey) : "1h";
  const rawLimit = Number(sp.get("limit") ?? 10);
  const limit = Number.isFinite(rawLimit) ? Math.max(10, Math.min(100, Math.floor(rawLimit))) : 10;
  const search = (sp.get("search") ?? "").trim().slice(0, 100);
  const rawMin = Number(sp.get("minScore") ?? 0);
  const minScore = Number.isFinite(rawMin) ? Math.max(0, Math.min(100, Math.floor(rawMin))) : 0;
  return { range, limit, search, minScore };
}
