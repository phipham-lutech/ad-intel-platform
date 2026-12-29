import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { ApiError, toApiError } from "../../api/client";
import { getClient } from "../../app/api";

import type { Schemas } from "../../api/client";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const DATA_HEALTH_KEY = "data-health";
export const REFRESH_MS = 60_000;
export const PAGE_LIMIT = 200;
export const MAX_PAGES = 10;

export interface ListResult<T> {
  items: T[];
  truncated: boolean;
}

interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

const unwrap = <T>(result: { data?: T | undefined; error?: unknown; response: Response }): T => {
  if (result.data === undefined) throw toApiError(result.error, result.response.status);
  return result.data;
};

const withCursor = (cursor: string | null): { cursor?: string } => (cursor === null ? {} : { cursor });

export const fetchAllPages = async <T>(
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
): Promise<ListResult<T>> => {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result: Page<T> = await fetchPage(cursor);
    items.push(...result.items);
    cursor = result.next_cursor;
    if (cursor === null) return { items, truncated: false };
  }
  return { items, truncated: true };
};

const platformQuery = (platform: string): { platform?: string } => (platform === "all" ? {} : { platform });

const REFRESH = { refetchInterval: REFRESH_MS, placeholderData: keepPreviousData } as const;

export const useHealthSummary = (platform: string): UseQueryResult<Schemas["DataHealthSummary"], ApiError> =>
  useQuery<Schemas["DataHealthSummary"], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "summary", platform],
    queryFn: async () =>
      unwrap(await getClient().GET("/data-health/summary", { params: { query: platformQuery(platform) } })),
    ...REFRESH,
  });

export const useGaps = (platform: string): UseQueryResult<ListResult<Schemas["Gap"]>, ApiError> =>
  useQuery<ListResult<Schemas["Gap"]>, ApiError>({
    queryKey: [DATA_HEALTH_KEY, "gaps", platform],
    queryFn: () =>
      fetchAllPages(async (cursor) =>
        unwrap(
          await getClient().GET("/data-health/gaps", {
            params: { query: { limit: PAGE_LIMIT, ...platformQuery(platform), ...withCursor(cursor) } },
          }),
        ),
      ),
    ...REFRESH,
  });

export const useAnomalyHolds = (platform: string): UseQueryResult<ListResult<Schemas["AnomalyHold"]>, ApiError> =>
  useQuery<ListResult<Schemas["AnomalyHold"]>, ApiError>({
    queryKey: [DATA_HEALTH_KEY, "holds", platform],
    queryFn: () =>
      fetchAllPages(async (cursor) =>
        unwrap(
          await getClient().GET("/data-health/anomaly-holds", {
            params: {
              query: { status: "open", limit: PAGE_LIMIT, ...platformQuery(platform), ...withCursor(cursor) },
            },
          }),
        ),
      ),
    ...REFRESH,
  });

export const useHealthAlerts = (): UseQueryResult<ListResult<Schemas["DataHealthAlert"]>, ApiError> =>
  useQuery<ListResult<Schemas["DataHealthAlert"]>, ApiError>({
    queryKey: [DATA_HEALTH_KEY, "alerts"],
    queryFn: () =>
      fetchAllPages(async (cursor) =>
        unwrap(
          await getClient().GET("/data-health/alerts", {
            params: { query: { status: "open", limit: PAGE_LIMIT, ...withCursor(cursor) } },
          }),
        ),
      ),
    ...REFRESH,
  });

export const useFreshness = (platform: string): UseQueryResult<ListResult<Schemas["Freshness"]>, ApiError> =>
  useQuery<ListResult<Schemas["Freshness"]>, ApiError>({
    queryKey: [DATA_HEALTH_KEY, "freshness", platform],
    queryFn: () =>
      fetchAllPages(async (cursor) =>
        unwrap(
          await getClient().GET("/data-health/freshness", {
            params: { query: { limit: PAGE_LIMIT, ...platformQuery(platform), ...withCursor(cursor) } },
          }),
        ),
      ),
    ...REFRESH,
  });

export const useTrackedAccounts = (platform: string): UseQueryResult<ListResult<Schemas["AdAccount"]>, ApiError> =>
  useQuery<ListResult<Schemas["AdAccount"]>, ApiError>({
    queryKey: [DATA_HEALTH_KEY, "ad-accounts", platform],
    queryFn: () =>
      fetchAllPages(async (cursor) =>
        unwrap(
          await getClient().GET("/ad-accounts", {
            params: {
              query: { is_tracked: true, limit: PAGE_LIMIT, ...platformQuery(platform), ...withCursor(cursor) },
            },
          }),
        ),
      ),
    ...REFRESH,
  });

export const useReleaseHold = (): UseMutationResult<Schemas["AnomalyHold"], ApiError, string> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["AnomalyHold"], ApiError, string>({
    mutationFn: async (id) =>
      unwrap(await getClient().POST("/data-health/anomaly-holds/{id}/release", { params: { path: { id } } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [DATA_HEALTH_KEY] });
    },
  });
};

export const useReconciliationSummary = (): UseQueryResult<Schemas["ReconciliationSummary"], ApiError> =>
  useQuery<Schemas["ReconciliationSummary"], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "reconciliation"],
    queryFn: async () => unwrap(await getClient().GET("/data-health/reconciliation")),
    ...REFRESH,
  });

export type SyncScope = "window" | "today";

// Queues a sync on the worker: the whole window (today and yesterday first) or today only. The worker picks it up
// within a minute, so the list refreshes after it.
export const useRunReconcile = (): UseMutationResult<{ status: "queued" }, ApiError, SyncScope> => {
  const queryClient = useQueryClient();
  return useMutation<{ status: "queued" }, ApiError, SyncScope>({
    mutationFn: async (scope) => unwrap(await getClient().POST("/data-health/reconcile", { body: { scope } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [DATA_HEALTH_KEY] });
    },
  });
};

export type HourSyncItem = Schemas["HourSyncItem"];

// Queues a pull of exactly these hours; the worker starts it at once.
export const useSyncHours = (): UseMutationResult<Schemas["HourSyncQueued"], ApiError, HourSyncItem[]> =>
  useMutation<Schemas["HourSyncQueued"], ApiError, HourSyncItem[]>({
    mutationFn: async (items) => unwrap(await getClient().POST("/data-health/sync-hours", { body: { items } })),
  });

const FOLLOW_EVERY_MS = 10_000;
const HOUR_LISTS: readonly unknown[] = ["gaps", "holds", "freshness"];

// Reads the lists behind the heatmap more often while sent hours are on their way.
export const useFollowHours = (active: boolean): void => {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => {
      void queryClient.invalidateQueries(
        { queryKey: [DATA_HEALTH_KEY], predicate: (query) => HOUR_LISTS.includes(query.queryKey[1]) },
        { cancelRefetch: false },
      );
    }, FOLLOW_EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active, queryClient]);
};

export { ApiError };
