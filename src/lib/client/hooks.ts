"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/client/api";
import { usePrefs } from "@/components/prefs";
import type {
  AccessResponseDTO,
  AwarenessDTO,
  CollectorRunDTO,
  DomainSyncActionDTO,
  DomainSyncViewDTO,
  FleetStatusDTO,
  HealthDTO,
  InventoryDTO,
  InventorySummaryDTO,
  NodeDetailDTO,
  NodesListDTO,
  OverviewDTO,
  McpProbeDTO,
  McpSettingsViewDTO,
  RangeKey,
  StorageDTO,
} from "@/lib/shared/dto";


export function useFleetStatus() {
  const { refreshMs } = usePrefs();
  return useQuery({
    queryKey: ["fleet-status"],
    queryFn: ({ signal }) => apiGet<FleetStatusDTO>("/api/status", signal),
    refetchInterval: refreshMs,
    placeholderData: keepPreviousData,
  });
}

export function useOverview() {
  const { refreshMs } = usePrefs();
  return useQuery({
    queryKey: ["overview"],
    queryFn: ({ signal }) => apiGet<OverviewDTO>("/api/overview", signal),
    refetchInterval: refreshMs,
    placeholderData: keepPreviousData,
  });
}

export function useNodes() {
  const { refreshMs } = usePrefs();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["nodes"],
    queryFn: ({ signal }) => apiGet<NodesListDTO>("/api/nodes", signal),
    refetchInterval: refreshMs,
    placeholderData: (prev) => {
      if (prev) return prev;
      const ov = qc.getQueryData<OverviewDTO>(["overview"]);
      if (!ov) return undefined;
      return {
        generatedAt: ov.generatedAt,
        panelTime: ov.panelTime,
        panelVersion: ov.panelVersion,
        nodes: ov.nodes,
        warnings: ov.warnings,
      };
    },
  });
}

export function useNodeDetail(id: number, range: RangeKey) {
  const { refreshMs } = usePrefs();
  return useQuery({
    queryKey: ["node", id, range],
    queryFn: ({ signal }) => apiGet<NodeDetailDTO>(`/api/nodes/${id}?range=${range}`, signal),
    refetchInterval: refreshMs,
    placeholderData: keepPreviousData,
  });
}

export function useAccess(search: string) {
  const qs = search.startsWith("?") ? search : `?${search}`;
  return useQuery({
    queryKey: ["access", qs],
    queryFn: ({ signal }) => apiGet<AccessResponseDTO>(`/api/access${qs}`, signal),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useInventory() {
  return useQuery({
    queryKey: ["inventory"],
    queryFn: ({ signal }) => apiGet<InventoryDTO>("/api/inventory", signal),
    staleTime: 120_000,
    refetchInterval: 300_000,
  });
}

export function useInventorySummary(enabled = true) {
  return useQuery({
    queryKey: ["inventory-summary"],
    queryFn: ({ signal }) => apiGet<InventorySummaryDTO>("/api/inventory?summary=1", signal),
    staleTime: 120_000,
    enabled,
  });
}

export function useAwareness(search: string) {
  const { refreshMs } = usePrefs();
  const qs = search.startsWith("?") ? search : `?${search}`;
  return useQuery({
    queryKey: ["awareness", qs],
    queryFn: ({ signal }) => apiGet<AwarenessDTO>(`/api/awareness${qs}`, signal),
    refetchInterval: refreshMs,
    placeholderData: keepPreviousData,
  });
}

export function useStorage(enabled = true) {
  return useQuery({
    queryKey: ["storage"],
    queryFn: ({ signal }) => apiGet<StorageDTO>("/api/storage", signal),
    staleTime: 15_000,
    refetchInterval: enabled ? 60_000 : false,
    enabled,
  });
}

export function useCollectorRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (minutes: number) => apiPost<CollectorRunDTO>("/api/collector/run", { minutes }),
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["awareness"] }),
        qc.invalidateQueries({ queryKey: ["storage"] }),
        qc.invalidateQueries({ queryKey: ["access"] }),
      ]);
    },
  });
}

export function useMcpSettings() {
  return useQuery({
    queryKey: ["mcp-settings"],
    queryFn: ({ signal }) => apiGet<McpSettingsViewDTO>("/api/settings/mcp", signal),
    staleTime: 10_000,
  });
}

export type McpSettingsInput = { url: string; credential: string | null; action?: "save" | "probe" | "clear" };

export function useMcpSettingsSave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: McpSettingsInput) =>
      apiPost<{ ok: boolean; saved?: { url: string; credentialSet: boolean }; settings: McpSettingsViewDTO }>(
        "/api/settings/mcp",
        { ...input, action: input.action ?? "save" },
      ),
    onSettled: async () => {
      await qc.invalidateQueries();
    },
  });
}

export function useMcpProbe() {
  return useMutation({
    mutationFn: (input: { url: string; credential: string | null }) =>
      apiPost<McpProbeDTO>("/api/settings/mcp", { ...input, action: "probe" }),
  });
}

export function useDomainSync() {
  return useQuery({
    queryKey: ["domain-sync"],
    queryFn: ({ signal }) => apiGet<DomainSyncViewDTO>("/api/settings/domain-sync", signal),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
}

export type DomainSyncSaveInput = { enabled: boolean; intervalHours: number; sourceIds: string[] };

export function useDomainSyncSave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DomainSyncSaveInput) =>
      apiPost<DomainSyncActionDTO>("/api/settings/domain-sync", { ...input, action: "save" }),
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["domain-sync"] }),
        qc.invalidateQueries({ queryKey: ["storage"] }),
      ]);
    },
  });
}

export function useDomainSyncRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<DomainSyncActionDTO>("/api/settings/domain-sync", { action: "run" }),
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["domain-sync"] }),
        qc.invalidateQueries({ queryKey: ["awareness"] }),
        qc.invalidateQueries({ queryKey: ["storage"] }),
        qc.invalidateQueries({ queryKey: ["health"] }),
      ]);
    },
  });
}

export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => apiGet<HealthDTO>("/api/health", signal),
    staleTime: 30_000,
  });
}

export function useRefreshAll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await apiPost<{ ok: boolean }>("/api/refresh");
    },
    onSettled: async () => {
      await qc.invalidateQueries();
    },
  });
}
