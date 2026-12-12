import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { API_BASE_PATH, ApiError, createApiClient, toApiError } from "../../api/client";

import type { ApiClient, Schemas } from "../../api/client";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const DATA_HEALTH_KEY = "data-health";
export const REFRESH_MS = 60_000;
const PAGE_LIMIT = 200;

let shared: ApiClient | undefined;

const getClient = (): ApiClient => {
  shared ??= createApiClient({ baseUrl: `${globalThis.location.origin}${API_BASE_PATH}` });
  return shared;
};

const unwrap = <T>(result: { data?: T | undefined; error?: unknown; response: Response }): T => {
  if (result.data === undefined) throw toApiError(result.error, result.response.status);
  return result.data;
};

const platformQuery = (platform: string): { platform?: string } => (platform === "all" ? {} : { platform });

const REFRESH = { refetchInterval: REFRESH_MS, placeholderData: keepPreviousData } as const;

export const useGaps = (platform: string): UseQueryResult<Schemas["Gap"][], ApiError> =>
  useQuery<Schemas["Gap"][], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "gaps", platform],
    queryFn: async () =>
      unwrap(
        await getClient().GET("/data-health/gaps", {
          params: { query: { limit: PAGE_LIMIT, ...platformQuery(platform) } },
        }),
      ).items,
    ...REFRESH,
  });

export const useAnomalyHolds = (platform: string): UseQueryResult<Schemas["AnomalyHold"][], ApiError> =>
  useQuery<Schemas["AnomalyHold"][], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "holds", platform],
    queryFn: async () =>
      unwrap(
        await getClient().GET("/data-health/anomaly-holds", {
          params: { query: { status: "open", limit: PAGE_LIMIT, ...platformQuery(platform) } },
        }),
      ).items,
    ...REFRESH,
  });

export const useHealthAlerts = (): UseQueryResult<Schemas["DataHealthAlert"][], ApiError> =>
  useQuery<Schemas["DataHealthAlert"][], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "alerts"],
    queryFn: async () =>
      unwrap(await getClient().GET("/data-health/alerts", { params: { query: { status: "open", limit: PAGE_LIMIT } } }))
        .items,
    ...REFRESH,
  });

export const useTrackedAccounts = (platform: string): UseQueryResult<Schemas["AdAccount"][], ApiError> =>
  useQuery<Schemas["AdAccount"][], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "ad-accounts", platform],
    queryFn: async () =>
      unwrap(
        await getClient().GET("/ad-accounts", {
          params: { query: { is_tracked: true, limit: PAGE_LIMIT, ...platformQuery(platform) } },
        }),
      ).items,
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

export { ApiError };
