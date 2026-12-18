import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getApi, unwrap } from "../connections/form-kit";

import type { Schemas } from "../../../api/client";
import type { ApiError } from "../../../app/api";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

export const AI_PURPOSE_SETTINGS_KEY = ["settings", "ai-purpose-settings"] as const;

export const useAiPurposeSettings = (): UseQueryResult<Schemas["AiPurposeSettings"], ApiError> =>
  useQuery<Schemas["AiPurposeSettings"], ApiError>({
    queryKey: AI_PURPOSE_SETTINGS_KEY,
    queryFn: async () => unwrap(await getApi().GET("/ai-purpose-settings")),
  });

export const useSaveAiPurposeSettings = (): UseMutationResult<
  Schemas["AiPurposeSettings"],
  ApiError,
  Schemas["AiPurposeSettingsInput"]
> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["AiPurposeSettings"], ApiError, Schemas["AiPurposeSettingsInput"]>({
    mutationFn: async (body) => unwrap(await getApi().PUT("/ai-purpose-settings", { body })),
    onSuccess: (saved) => {
      queryClient.setQueryData(AI_PURPOSE_SETTINGS_KEY, saved);
    },
  });
};
