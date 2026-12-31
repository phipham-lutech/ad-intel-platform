import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toApiError } from "../../../api/client";

import { getApi, unwrap } from "./form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { StepUpApi } from "./form-kit";
import type { UseInfiniteQueryResult, UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const CREDENTIALS_KEY = ["settings", "credentials"] as const;
export const AD_ACCOUNTS_KEY = ["settings", "ad-accounts"] as const;
export const LLM_KEYS_KEY = ["settings", "llm-keys"] as const;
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

const useRefreshCredentials = (): (() => Promise<void>) => {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: CREDENTIALS_KEY });
    await queryClient.invalidateQueries({ queryKey: AD_ACCOUNTS_KEY });
  };
};

export const useSaveCredential = (
  stepUp: StepUpApi,
): UseMutationResult<Schemas["Credential"], ApiError, CredentialSubmit> => {
  const refresh = useRefreshCredentials();
  return useMutation<Schemas["Credential"], ApiError, CredentialSubmit>({
    mutationFn: ({ id, body }) =>
      stepUp.run(async () =>
        unwrap(
          id === null
            ? await getApi().POST("/credentials", { body })
            : await getApi().PUT("/credentials/{id}", { params: { path: { id } }, body }),
        ),
      ),
    onSuccess: refresh,
  });
};

export interface CredentialPatch {
  id: string;
  body: Schemas["CredentialUpdate"];
}

export const useUpdateCredential = (): UseMutationResult<Schemas["Credential"], ApiError, CredentialPatch> => {
  const refresh = useRefreshCredentials();
  return useMutation<Schemas["Credential"], ApiError, CredentialPatch>({
    mutationFn: async ({ id, body }) =>
      unwrap(await getApi().PATCH("/credentials/{id}", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
};

export const useDeleteCredential = (stepUp: StepUpApi): UseMutationResult<undefined, ApiError, string> => {
  const refresh = useRefreshCredentials();
  return useMutation<undefined, ApiError, string>({
    mutationFn: async (id) =>
      stepUp.run(async () => {
        const result = await getApi().DELETE("/credentials/{id}", { params: { path: { id } } });
        if (result.error !== undefined) throw toApiError(result.error, result.response.status);
        return undefined;
      }),
    onSuccess: refresh,
  });
};

export interface AdAccountFilter {
  platform: string;
  tracked: "all" | "tracked" | "untracked";
  q: string;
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
              ...(filter.q === "" ? {} : { q: filter.q }),
            },
          },
        }),
      ),
  });

// Under AD_ACCOUNTS_KEY so tracking an account or changing a credential refreshes the counts with the list.
export const useAdAccountSummary = (): UseQueryResult<Schemas["AdAccountSummary"], ApiError> =>
  useQuery<Schemas["AdAccountSummary"], ApiError>({
    queryKey: [...AD_ACCOUNTS_KEY, "summary"],
    queryFn: async () => unwrap(await getApi().GET("/ad-accounts/summary")),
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

export const useTrackAllAdAccounts = (): UseMutationResult<
  Schemas["AdAccountBulkTrackResult"],
  ApiError,
  { filter: AdAccountFilter; isTracked: boolean }
> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["AdAccountBulkTrackResult"], ApiError, { filter: AdAccountFilter; isTracked: boolean }>({
    mutationFn: async ({ filter, isTracked }) =>
      unwrap(
        await getApi().POST("/ad-accounts/tracking", {
          body: {
            is_tracked: isTracked,
            ...(filter.platform === "all" ? {} : { platform: filter.platform }),
            ...(filter.q === "" ? {} : { q: filter.q }),
            ...(filter.tracked === "all" ? {} : { current_is_tracked: filter.tracked === "tracked" }),
          },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AD_ACCOUNTS_KEY });
    },
  });
};

export const useLlmKeys = (): UseQueryResult<Schemas["LlmKey"][], ApiError> =>
  useQuery<Schemas["LlmKey"][], ApiError>({
    queryKey: LLM_KEYS_KEY,
    queryFn: async () => unwrap(await getApi().GET("/llm-keys")).items,
  });

const useRefreshLlmKeys = (): (() => Promise<void>) => {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: LLM_KEYS_KEY });
  };
};

export const useCreateLlmKey = (
  stepUp: StepUpApi,
): UseMutationResult<Schemas["LlmKey"], ApiError, Schemas["LlmKeyInput"]> => {
  const refresh = useRefreshLlmKeys();
  return useMutation<Schemas["LlmKey"], ApiError, Schemas["LlmKeyInput"]>({
    mutationFn: async (body) => stepUp.run(async () => unwrap(await getApi().POST("/llm-keys", { body }))),
    onSuccess: refresh,
  });
};

export interface LlmKeyPatch {
  id: string;
  body: Schemas["LlmKeyUpdate"];
}

export const useUpdateLlmKey = (): UseMutationResult<Schemas["LlmKey"], ApiError, LlmKeyPatch> => {
  const refresh = useRefreshLlmKeys();
  return useMutation<Schemas["LlmKey"], ApiError, LlmKeyPatch>({
    mutationFn: async ({ id, body }) =>
      unwrap(await getApi().PATCH("/llm-keys/{id}", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
};

export interface LlmKeySecretSubmit {
  id: string;
  secret: Record<string, string>;
}

export const useReplaceLlmKeySecret = (
  stepUp: StepUpApi,
): UseMutationResult<Schemas["LlmKey"], ApiError, LlmKeySecretSubmit> => {
  const refresh = useRefreshLlmKeys();
  return useMutation<Schemas["LlmKey"], ApiError, LlmKeySecretSubmit>({
    mutationFn: async ({ id, secret }) =>
      stepUp.run(async () =>
        unwrap(await getApi().PUT("/llm-keys/{id}/secret", { params: { path: { id } }, body: { secret } })),
      ),
    onSuccess: refresh,
  });
};

export const useTestLlmKey = (): UseMutationResult<Schemas["LlmKey"], ApiError, string> => {
  const refresh = useRefreshLlmKeys();
  return useMutation<Schemas["LlmKey"], ApiError, string>({
    mutationFn: async (id) => unwrap(await getApi().POST("/llm-keys/{id}/test", { params: { path: { id } } })),
    onSettled: refresh,
  });
};

export const useDeleteLlmKey = (stepUp: StepUpApi): UseMutationResult<undefined, ApiError, string> => {
  const refresh = useRefreshLlmKeys();
  return useMutation<undefined, ApiError, string>({
    mutationFn: async (id) =>
      stepUp.run(async () => {
        const result = await getApi().DELETE("/llm-keys/{id}", { params: { path: { id } } });
        if (result.error !== undefined) throw toApiError(result.error, result.response.status);
        return undefined;
      }),
    onSuccess: refresh,
  });
};
