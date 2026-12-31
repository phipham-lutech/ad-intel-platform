import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getClient, unwrap } from "../../app/api";

import type { Schemas } from "../../api/client";
import type { ApiError } from "../../app/api";
import type { DateWindow } from "../../components/filters";
import type { CreativeCost, RankingMetric, WinningPattern } from "./model";
import type { UseQueryResult } from "@tanstack/react-query";

export interface WinningPatternOptions {
  window: DateWindow;
  ranking?: RankingMetric | undefined;
  minSpend?: number | undefined;
  platform?: string | null | undefined;
  cohortAge?: Schemas["CohortAge"] | undefined;
}

export interface WinningPatternQuery {
  from: string;
  to: string;
  ranking?: RankingMetric;
  min_spend?: string;
  platform?: string;
  cohort_age?: Schemas["CohortAge"];
}

export const buildWinningPatternQuery = (options: WinningPatternOptions): WinningPatternQuery => ({
  from: options.window.from,
  to: options.window.to,
  ...(options.ranking ? { ranking: options.ranking } : {}),
  ...(options.minSpend === undefined ? {} : { min_spend: String(options.minSpend) }),
  ...(options.platform ? { platform: options.platform } : {}),
  ...(options.cohortAge ? { cohort_age: options.cohortAge } : {}),
});

export const useWinningPattern = (
  appId: string | null,
  options: WinningPatternOptions,
  keepPrevious = false,
): UseQueryResult<WinningPattern, ApiError> => {
  const query = buildWinningPatternQuery(options);
  return useQuery<WinningPattern, ApiError>({
    queryKey: ["winning-pattern", appId, query],
    queryFn: async () =>
      unwrap(await getClient().GET("/apps/{id}/winning-pattern", { params: { path: { id: appId ?? "" }, query } })),
    enabled: appId !== null,
    ...(keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
};

export interface CreativeCostOptions {
  window: DateWindow;
  platform?: string | null | undefined;
}

export const useCreativeCost = (
  appId: string | null,
  { window, platform }: CreativeCostOptions,
): UseQueryResult<CreativeCost, ApiError> => {
  const query = { from: window.from, to: window.to, ...(platform ? { platform } : {}) };
  return useQuery<CreativeCost, ApiError>({
    queryKey: ["creative-cost", appId, query],
    queryFn: async () =>
      unwrap(await getClient().GET("/apps/{id}/creative-cost", { params: { path: { id: appId ?? "" }, query } })),
    enabled: appId !== null,
    placeholderData: keepPreviousData,
  });
};
