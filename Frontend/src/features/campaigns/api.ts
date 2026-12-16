import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getClient, unwrap } from "../../app/api";

import type { Schemas } from "../../api/client";
import type { ApiError } from "../../app/api";
import type { DateWindow } from "../../components/filters";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

const NOT_FOUND_STATUS = 404;

export type RevenueSplit = Schemas["RevenueSplit"];
export type DailyFigures = Schemas["DailyFigures"];
export type DailyRow = Schemas["DailyRow"];
export type DailyReport = Schemas["DailyReport"];
export type CountryFigures = Schemas["CountryFigures"];
export type CountryRow = Schemas["CountryRow"];
export type CountryReport = Schemas["CountryReport"];

const retryUnlessMissing = (count: number, error: ApiError): boolean => error.status !== NOT_FOUND_STATUS && count < 1;

export const campaignKey = (id: string) => ["campaign", id] as const;

export const useCampaign = (id: string, window?: DateWindow): UseQueryResult<Schemas["CampaignDetail"], ApiError> =>
  useQuery<Schemas["CampaignDetail"], ApiError>({
    queryKey: [...campaignKey(id), window?.from ?? null, window?.to ?? null],
    retry: retryUnlessMissing,
    queryFn: async () =>
      unwrap(
        await getClient().GET("/campaigns/{id}", {
          params: { path: { id }, ...(window === undefined ? {} : { query: window }) },
        }),
      ),
  });

export const useCampaignDaily = (id: string, window: DateWindow): UseQueryResult<DailyReport, ApiError> =>
  useQuery<DailyReport, ApiError>({
    queryKey: ["campaign-daily", id, window.from, window.to],
    retry: retryUnlessMissing,
    queryFn: async () =>
      unwrap(await getClient().GET("/campaigns/{id}/daily", { params: { path: { id }, query: window } })),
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

export const useCampaignCountries = (id: string, window: DateWindow): UseQueryResult<CountryReport, ApiError> =>
  useQuery<CountryReport, ApiError>({
    queryKey: ["campaign-countries", id, window.from, window.to],
    retry: retryUnlessMissing,
    queryFn: async () =>
      unwrap(await getClient().GET("/campaigns/{id}/countries", { params: { path: { id }, query: window } })),
  });
