import "server-only";

type Entry = { value: unknown; at: number };

interface MemoGlobals {
  __sogaMemo?: Map<string, Entry>;
  __sogaMemoInflight?: Map<string, Promise<unknown>>;
  __sogaMemoEpoch?: number;
}

const g = globalThis as unknown as MemoGlobals;
const store: Map<string, Entry> = (g.__sogaMemo ??= new Map());
const inflight: Map<string, Promise<unknown>> = (g.__sogaMemoInflight ??= new Map());

export type MemoResult<T> = { data: T; at: number; stale: boolean };

/**
 * Small TTL memo for composed queries (fan-outs, aggregations) with in-flight
 * de-duplication. On failure the last good value is served with `stale: true`.
 */
function storeGet(key: string): Entry | undefined {
  const hit = store.get(key);
  if (hit !== undefined) {
    store.delete(key);
    store.set(key, hit);
  }
  return hit;
}

function storeSet(key: string, entry: Entry) {
  store.delete(key);
  store.set(key, entry);
  if (store.size > 300) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
}

export async function memo<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
  opts: { fresh?: boolean } = {},
): Promise<MemoResult<T>> {
  const hit = storeGet(key);
  if (!opts.fresh && hit && Date.now() - hit.at < ttlMs) {
    return { data: hit.value as T, at: hit.at, stale: false };
  }
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p || opts.fresh) {
    const reqEpoch = g.__sogaMemoEpoch ?? 0;
    const next = fn()
      .then((value) => {
        if ((g.__sogaMemoEpoch ?? 0) === reqEpoch && inflight.get(key) === next) {
          storeSet(key, { value, at: Date.now() });
        }
        return value;
      })
      .finally(() => {
        if (inflight.get(key) === next) inflight.delete(key);
      });
    p = next;
    inflight.set(key, next);
  }
  try {
    const data = await p;
    return { data, at: store.get(key)?.at ?? Date.now(), stale: false };
  } catch (err) {
    const last = storeGet(key);
    if (last) return { data: last.value as T, at: last.at, stale: true };
    throw err;
  }
}

export function invalidateMemoPrefix(prefix: string) {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
  for (const key of inflight.keys()) {
    if (key.startsWith(prefix)) inflight.delete(key);
  }
}

export function clearMemo() {
  g.__sogaMemoEpoch = (g.__sogaMemoEpoch ?? 0) + 1;
  store.clear();
  inflight.clear();
}
