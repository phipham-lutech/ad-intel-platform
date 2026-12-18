import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { resolveRange } from "../../../components/filters";
import { getApi, unwrap } from "../connections/form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const APPS_KEY = ["settings", "apps"] as const;
export const ADJUST_KEY = ["settings", "adjust-mappings"] as const;
export const UNMAPPED_KEY = ["settings", "unmapped-campaigns"] as const;
const PAGE_LIMIT = 200;

export const useAllApps = (): UseQueryResult<Schemas["App"][], ApiError> =>
  useQuery<Schemas["App"][], ApiError>({
    queryKey: APPS_KEY,
    queryFn: async () => {
      const items: Schemas["App"][] = [];
      let cursor: string | undefined;
      do {
        const page = unwrap(
          await getApi().GET("/apps", { params: { query: { limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) } } }),
        );
        items.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor !== undefined);
      return items;
    },
  });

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

export const useUnmappedCampaigns = (): UseQueryResult<Schemas["CampaignRow"][], ApiError> =>
  useQuery<Schemas["CampaignRow"][], ApiError>({
    queryKey: UNMAPPED_KEY,
    queryFn: async () => {
      const window = resolveRange("90d");
      const rows: Schemas["CampaignRow"][] = [];
      let cursor: string | undefined;
      do {
        const page = unwrap(
          await getApi().GET("/campaigns", {
            params: { query: { ...window, limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) } },
          }),
        );
        rows.push(...page.items.filter((row) => row.app_id === null));
        cursor = page.next_cursor ?? undefined;
      } while (cursor !== undefined);
      return rows;
    },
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
