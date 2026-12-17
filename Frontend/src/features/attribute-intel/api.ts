import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getClient, unwrap } from "../../app/api";

import type { Schemas } from "../../api/client";
import type { ApiError } from "../../app/api";
import type { DateWindow } from "../../components/filters";
import type { AttributePerformance, RankingMetric, WinningPattern } from "./model";
import type { UseQueryResult } from "@tanstack/react-query";

export interface PerformanceScope {
  window: DateWindow;
  appId?: string | null | undefined;
  os?: Schemas["Os"] | null | undefined;
  platform?: string | null | undefined;
  attribute?: string | undefined;
  cohortAge?: Schemas["CohortAge"] | undefined;
}

export interface PerformanceQuery {
  from: string;
  to: string;
  app_id?: string;
  os?: Schemas["Os"];
  platform?: string;
  attribute?: string;
  cohort_age?: Schemas["CohortAge"];
}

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

export const buildPerformanceQuery = (scope: PerformanceScope): PerformanceQuery => ({
  from: scope.window.from,
  to: scope.window.to,
  ...(scope.appId ? { app_id: scope.appId } : {}),
  ...(scope.os ? { os: scope.os } : {}),
  ...(scope.platform ? { platform: scope.platform } : {}),
  ...(scope.attribute ? { attribute: scope.attribute } : {}),
  ...(scope.cohortAge ? { cohort_age: scope.cohortAge } : {}),
});

export const buildWinningPatternQuery = (options: WinningPatternOptions): WinningPatternQuery => ({
  from: options.window.from,
  to: options.window.to,
  ...(options.ranking ? { ranking: options.ranking } : {}),
  ...(options.minSpend === undefined ? {} : { min_spend: String(options.minSpend) }),
  ...(options.platform ? { platform: options.platform } : {}),
  ...(options.cohortAge ? { cohort_age: options.cohortAge } : {}),
});

export const useAttributePerformance = (
  scope: PerformanceScope,
  enabled = true,
): UseQueryResult<AttributePerformance, ApiError> => {
  const query = buildPerformanceQuery(scope);
  return useQuery<AttributePerformance, ApiError>({
    queryKey: ["attribute-performance", query],
    queryFn: async () => unwrap(await getClient().GET("/creative-attributes/performance", { params: { query } })),
    enabled,
  });
};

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
