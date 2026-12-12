import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getApi, unwrap } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { StepUpApi } from "./form-kit";
import type { UseInfiniteQueryResult, UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const CREDENTIALS_KEY = ["settings", "credentials"] as const;
export const AD_ACCOUNTS_KEY = ["settings", "ad-accounts"] as const;
const PAGE_SIZE = 50;

export const useCredentials = (): UseQueryResult<Schemas["Credential"][], ApiError> =>
  useQuery<Schemas["Credential"][], ApiError>({
    queryKey: CREDENTIALS_KEY,
    queryFn: async () => unwrap(await getApi().GET("/credentials")).items,
  });

export interface CredentialSubmit {
  id: string | null;
  body: Schemas["CredentialInput"];
}

export const useSaveCredential = (
  stepUp: StepUpApi,
): UseMutationResult<Schemas["Credential"], ApiError, CredentialSubmit> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["Credential"], ApiError, CredentialSubmit>({
    mutationFn: ({ id, body }) =>
      stepUp.run(async () =>
        unwrap(
          id === null
            ? await getApi().POST("/credentials", { body })
            : await getApi().PUT("/credentials/{id}", { params: { path: { id } }, body }),
        ),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: CREDENTIALS_KEY });
      await queryClient.invalidateQueries({ queryKey: AD_ACCOUNTS_KEY });
    },
  });
};

export interface AdAccountFilter {
  platform: string;
  tracked: "all" | "tracked" | "untracked";
}

export const useAdAccounts = (
  filter: AdAccountFilter,
): UseInfiniteQueryResult<{ pages: Schemas["AdAccountPage"][]; pageParams: (string | undefined)[] }, ApiError> =>
  useInfiniteQuery<
    Schemas["AdAccountPage"],
    ApiError,
    { pages: Schemas["AdAccountPage"][]; pageParams: (string | undefined)[] },
    readonly unknown[],
    string | undefined
  >({
    queryKey: [...AD_ACCOUNTS_KEY, filter],
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await getApi().GET("/ad-accounts", {
          params: {
            query: {
              limit: PAGE_SIZE,
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
              ...(filter.platform === "all" ? {} : { platform: filter.platform }),
              ...(filter.tracked === "all" ? {} : { is_tracked: filter.tracked === "tracked" }),
            },
          },
        }),
      ),
  });

export const useTrackAdAccount = (): UseMutationResult<
  Schemas["AdAccount"],
  ApiError,
  { id: string; isTracked: boolean }
> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["AdAccount"], ApiError, { id: string; isTracked: boolean }>({
    mutationFn: async ({ id, isTracked }) =>
      unwrap(await getApi().PATCH("/ad-accounts/{id}", { params: { path: { id } }, body: { is_tracked: isTracked } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AD_ACCOUNTS_KEY });
    },
  });
};
