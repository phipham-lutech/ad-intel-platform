import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getApi, unwrap } from "../connections/form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const NAMING_KEY = ["settings", "naming-conventions"] as const;
export const NAMING_ACCOUNTS_KEY = ["settings", "naming-ad-accounts"] as const;

export const useNamingAccounts = (): UseQueryResult<Schemas["AdAccount"][], ApiError> =>
  useQuery<Schemas["AdAccount"][], ApiError>({
    queryKey: NAMING_ACCOUNTS_KEY,
    queryFn: async () =>
      unwrap(await getApi().GET("/ad-accounts", { params: { query: { limit: 200, is_tracked: true } } })).items,
  });

export const useNamingConventions = (
  adAccountId: string | null,
): UseQueryResult<Schemas["NamingConvention"][], ApiError> =>
  useQuery<Schemas["NamingConvention"][], ApiError>({
    queryKey: [...NAMING_KEY, adAccountId],
    enabled: adAccountId !== null,
    queryFn: async () =>
      unwrap(
        await getApi().GET("/naming-conventions", {
          params: { query: { ...(adAccountId === null ? {} : { ad_account_id: adAccountId }) } },
        }),
      ).items,
  });

export const useCreateNaming = (
  stepUpRetry: <T>(action: () => Promise<T>, options?: { eager?: boolean }) => Promise<T>,
): UseMutationResult<Schemas["NamingConvention"], ApiError, Schemas["NamingConventionInput"]> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["NamingConvention"], ApiError, Schemas["NamingConventionInput"]>({
    mutationFn: (body) =>
      stepUpRetry(async () => unwrap(await getApi().POST("/naming-conventions", { body })), { eager: false }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: NAMING_KEY });
    },
  });
};

export const usePreviewNaming = (): UseMutationResult<
  Schemas["NamingPreview"],
  ApiError,
  { id: string; name: string }
> =>
  useMutation<Schemas["NamingPreview"], ApiError, { id: string; name: string }>({
    mutationFn: async ({ id, name }) =>
      unwrap(await getApi().POST("/naming-conventions/{id}/preview", { params: { path: { id } }, body: { name } })),
  });
