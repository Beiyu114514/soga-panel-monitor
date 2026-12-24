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
const clockListeners = new Set<ClockListener>();
let clock = 0;
let clockTimer: ReturnType<typeof setInterval> | null = null;

function publishClock() {
  clock = Date.now();
  for (const listener of clockListeners) listener();
}

function subscribeClock(listener: ClockListener) {
  if (clockListeners.size === 0) {
    clock = Date.now();
    clockTimer = setInterval(publishClock, 1000);
  }
  clockListeners.add(listener);
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}

const getClock = () => clock;
const getServerClock = () => 0;

/** Shared 1-second clock; returns 0 during SSR / before hydration. */
export function useNow(): number {
  return React.useSyncExternalStore(subscribeClock, getClock, getServerClock);
}
