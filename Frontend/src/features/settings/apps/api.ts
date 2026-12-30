import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { fetchApps } from "../../../app/api";
import { getApi, unwrap } from "../connections/form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { InfiniteData, UseInfiniteQueryResult, UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const APPS_KEY = ["settings", "apps"] as const;
export const ADJUST_KEY = ["settings", "adjust-mappings"] as const;
export const UNMAPPED_KEY = ["settings", "unmapped-campaigns"] as const;
const UNMAPPED_PAGE_SIZE = 25;

export const useAllApps = (): UseQueryResult<Schemas["App"][], ApiError> =>
  useQuery<Schemas["App"][], ApiError>({ queryKey: APPS_KEY, queryFn: fetchApps });

export const useAdjustMappings = (): UseQueryResult<Schemas["AdjustMapping"][], ApiError> =>
  useQuery<Schemas["AdjustMapping"][], ApiError>({
    queryKey: ADJUST_KEY,
    queryFn: async () => unwrap(await getApi().GET("/adjust-mappings")).items,
  });

export const useSaveApp = (): UseMutationResult<
  Schemas["App"],
  ApiError,
  { id: string | null; body: Schemas["AppInput"] }
> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["App"], ApiError, { id: string | null; body: Schemas["AppInput"] }>({
    mutationFn: async ({ id, body }) =>
      unwrap(
        id === null
          ? await getApi().POST("/apps", { body })
          : await getApi().PUT("/apps/{id}", { params: { path: { id } }, body }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: APPS_KEY });
      await queryClient.invalidateQueries({ queryKey: ADJUST_KEY });
      await queryClient.invalidateQueries({ queryKey: ["apps"] });
    },
  });
};

export const useSaveAdjustToken = (): UseMutationResult<
  Schemas["AdjustMapping"],
  ApiError,
  { appId: string; token: string }
> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["AdjustMapping"], ApiError, { appId: string; token: string }>({
    mutationFn: async ({ appId, token }) =>
      unwrap(
        await getApi().PUT("/adjust-mappings/{app_id}", {
          params: { path: { app_id: appId } },
          body: { adjust_app_token: token },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ADJUST_KEY });
      await queryClient.invalidateQueries({ queryKey: APPS_KEY });
    },
  });
};

export const useSyncAdjustTokens = (): UseMutationResult<Schemas["AdjustTokenSync"], ApiError, void> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["AdjustTokenSync"], ApiError>({
    mutationFn: async () => unwrap(await getApi().POST("/adjust-mappings/sync")),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ADJUST_KEY });
      await queryClient.invalidateQueries({ queryKey: APPS_KEY });
    },
  });
};

type UnmappedPage = Schemas["UnmappedCampaignPage"];

export const useUnmappedCampaigns = (): UseInfiniteQueryResult<InfiniteData<UnmappedPage>, ApiError> =>
  useInfiniteQuery<UnmappedPage, ApiError, InfiniteData<UnmappedPage>, typeof UNMAPPED_KEY, string | undefined>({
    queryKey: UNMAPPED_KEY,
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await getApi().GET("/unmapped-campaigns", {
          params: { query: { limit: UNMAPPED_PAGE_SIZE, ...(pageParam === undefined ? {} : { cursor: pageParam }) } },
        }),
      ),
  });

export const useAssignCampaignApp = (): UseMutationResult<
  Schemas["CampaignAppMapping"],
  ApiError,
  { campaignId: string; appId: string }
> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["CampaignAppMapping"], ApiError, { campaignId: string; appId: string }>({
    mutationFn: async ({ campaignId, appId }) =>
      unwrap(
        await getApi().PUT("/campaigns/{id}/app", { params: { path: { id: campaignId } }, body: { app_id: appId } }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: UNMAPPED_KEY });
      await queryClient.invalidateQueries({ queryKey: APPS_KEY });
      await queryClient.invalidateQueries({ queryKey: ["campaigns"] });
    },
  });
};

export const revenueSettingsKey = (appId: string) => ["settings", "revenue-settings", appId] as const;

export const useRevenueSettings = (appId: string): UseQueryResult<Schemas["RevenueSettings"], ApiError> =>
  useQuery<Schemas["RevenueSettings"], ApiError>({
    queryKey: revenueSettingsKey(appId),
    queryFn: async () => unwrap(await getApi().GET("/apps/{id}/revenue-settings", { params: { path: { id: appId } } })),
  });

export const useSaveRevenueSettings = (): UseMutationResult<
  Schemas["RevenueSettings"],
  ApiError,
  { appId: string; body: Schemas["RevenueSettingsInput"] }
> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["RevenueSettings"], ApiError, { appId: string; body: Schemas["RevenueSettingsInput"] }>({
    mutationFn: async ({ appId, body }) =>
      unwrap(await getApi().PUT("/apps/{id}/revenue-settings", { params: { path: { id: appId } }, body })),
    onSuccess: async (saved) => {
      queryClient.setQueryData(revenueSettingsKey(saved.app_id), saved);
      // ROAS, LTV and the Score of every screen read the counted revenue these settings shape.
      await queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[1] !== "revenue-settings",
      });
    },
  });
};
