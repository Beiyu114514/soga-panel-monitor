"use client";

import * as React from "react";
import { DEFAULT_THRESHOLDS, parseThresholds, type Thresholds } from "@/lib/shared/health";

export type Prefs = {
  /** 0 means paused */
  refreshSec: number;
  thresholds: Thresholds;
};

const STORAGE_KEY = "soga-monitor-prefs-v1";
const DEFAULT_PREFS: Prefs = { refreshSec: 30, thresholds: DEFAULT_THRESHOLDS };
export const REFRESH_OPTIONS = [
  { value: 0, label: "暂停" },
  { value: 15, label: "15 秒" },
  { value: 30, label: "30 秒" },
  { value: 60, label: "60 秒" },
];

const listeners = new Set<() => void>();
let cache: Prefs = DEFAULT_PREFS;
let loaded = false;

function readStorage(): Prefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as { refreshSec?: unknown; thresholds?: unknown };
    const refreshSec =
      typeof parsed.refreshSec === "number" && [0, 15, 30, 60].includes(parsed.refreshSec)
        ? parsed.refreshSec
        : DEFAULT_PREFS.refreshSec;
    return { refreshSec, thresholds: parseThresholds(parsed.thresholds) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function getSnapshot(): Prefs {
  if (!loaded) {
    cache = readStorage();
    loaded = true;
  }
  return cache;
}

const getServerSnapshot = () => DEFAULT_PREFS;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    cache = readStorage();
    loaded = true;
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function update(next: Prefs) {
  cache = next;
  loaded = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage might be unavailable */
  }
  emit();
}

type Ctx = {
  prefs: Prefs;
  refreshMs: number | false;
  setRefreshSec: (sec: number) => void;
  setThresholds: (t: Thresholds) => void;
  resetPrefs: () => void;
};

const PrefsContext = React.createContext<Ctx | null>(null);

export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const prefs = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const value = React.useMemo<Ctx>(
    () => ({
      prefs,
      refreshMs: prefs.refreshSec > 0 ? prefs.refreshSec * 1000 : false,
      setRefreshSec: (sec) => update({ ...getSnapshot(), refreshSec: sec }),
      setThresholds: (t) => update({ ...getSnapshot(), thresholds: t }),
      resetPrefs: () => update(DEFAULT_PREFS),
    }),
    [prefs],
  );

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): Ctx {
  const ctx = React.useContext(PrefsContext);
  if (!ctx) throw new Error("usePrefs must be used inside PrefsProvider");
  return ctx;
}
