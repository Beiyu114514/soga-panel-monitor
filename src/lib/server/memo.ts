import "server-only";

type Entry = { value: unknown; at: number };

interface MemoGlobals {
  __sogaMemo?: Map<string, Entry>;
  __sogaMemoInflight?: Map<string, Promise<unknown>>;
}

const g = globalThis as unknown as MemoGlobals;
const store: Map<string, Entry> = (g.__sogaMemo ??= new Map());
const inflight: Map<string, Promise<unknown>> = (g.__sogaMemoInflight ??= new Map());

export type MemoResult<T> = { data: T; at: number; stale: boolean };

/**
 * Small TTL memo for composed queries (fan-outs, aggregations) with in-flight
 * de-duplication. On failure the last good value is served with `stale: true`.
 */
export async function memo<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
  opts: { fresh?: boolean } = {},
): Promise<MemoResult<T>> {
  const hit = store.get(key);
  if (!opts.fresh && hit && Date.now() - hit.at < ttlMs) {
    return { data: hit.value as T, at: hit.at, stale: false };
  }
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p) {
    p = fn()
      .then((value) => {
        store.set(key, { value, at: Date.now() });
        if (store.size > 300) {
          const oldest = store.keys().next().value;
          if (oldest) store.delete(oldest);
        }
        return value;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, p);
  }
  try {
    const data = await p;
    return { data, at: store.get(key)?.at ?? Date.now(), stale: false };
  } catch (err) {
    const last = store.get(key);
    if (last) return { data: last.value as T, at: last.at, stale: true };
    throw err;
  }
}

export function clearMemo() {
  store.clear();
}
