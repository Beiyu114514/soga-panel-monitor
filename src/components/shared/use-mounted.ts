"use client";

import * as React from "react";

const noopSubscribe = () => () => {};
const getTrue = () => true;
const getFalse = () => false;

/** True only after hydration; avoids mismatches for theme- or time-dependent UI. */
export function useMounted(): boolean {
  return React.useSyncExternalStore(noopSubscribe, getTrue, getFalse);
}

type ClockListener = () => void;

function createSharedClock(intervalMs: number) {
  const listeners = new Set<ClockListener>();
  let value = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const publish = () => {
    value = Date.now();
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: ClockListener) => {
    if (listeners.size === 0) {
      value = Date.now();
      timer = setInterval(publish, intervalMs);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  };
  const get = () => value;
  const getServer = () => 0;
  return { subscribe, get, getServer };
}

const fastClock = createSharedClock(1_000);
const coarseClock = createSharedClock(30_000);

/** Shared 1-second clock; returns 0 during SSR / before hydration. */
export function useNow(): number {
  return React.useSyncExternalStore(fastClock.subscribe, fastClock.get, fastClock.getServer);
}

/** Shared 30-second clock for timestamps older than 1 minute; returns 0 during SSR. */
export function useCoarseNow(): number {
  return React.useSyncExternalStore(coarseClock.subscribe, coarseClock.get, coarseClock.getServer);
}
