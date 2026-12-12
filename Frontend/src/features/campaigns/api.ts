import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getClient, unwrap } from "../../app/api";

import type { Schemas } from "../../api/client";
import type { ApiError } from "../../app/api";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

const NOT_FOUND_STATUS = 404;

export const campaignKey = (id: string) => ["campaign", id] as const;

export const useCampaign = (id: string): UseQueryResult<Schemas["CampaignDetail"], ApiError> =>
  useQuery<Schemas["CampaignDetail"], ApiError>({
    queryKey: campaignKey(id),
    retry: (count, error) => error.status !== NOT_FOUND_STATUS && count < 1,
    queryFn: async () => unwrap(await getClient().GET("/campaigns/{id}", { params: { path: { id } } })),
  });

export const useRequestRecommendation = (
  campaignId: string,
): UseMutationResult<Schemas["Recommendation"], ApiError, string> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["Recommendation"], ApiError, string>({
    mutationFn: async (evaluationId) =>
      unwrap(await getClient().POST("/recommendations", { body: { evaluation_id: evaluationId } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: campaignKey(campaignId) });
    },
  });
};

interface Decision {
  id: string;
  status: Schemas["RecommendationDecisionStatus"];
}

export const useDecideRecommendation = (
  campaignId: string,
): UseMutationResult<Schemas["Recommendation"], ApiError, Decision> => {
  const queryClient = useQueryClient();
  return useMutation<Schemas["Recommendation"], ApiError, Decision>({
    mutationFn: async ({ id, status }) =>
      unwrap(await getClient().PATCH("/recommendations/{id}", { params: { path: { id } }, body: { status } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: campaignKey(campaignId) });
    },
  });
};
