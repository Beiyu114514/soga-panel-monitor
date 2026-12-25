/**
 * Next.js server startup hook: starts the low-rate access-log collector that
 * feeds the local SQLite history store. Skipped during build and on non-Node
 * runtimes.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { startCollector } = await import("@/lib/server/collector");
  const { startDomainSyncScheduler } = await import("@/lib/server/domain-sync");
  startCollector();
  startDomainSyncScheduler();
}
