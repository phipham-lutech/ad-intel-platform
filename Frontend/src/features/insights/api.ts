import { queryOptions, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import { getClient, unwrap } from "../../app/api";
import { DEFAULT_FILTERS } from "../../components/filters";

import { evidenceOf, LIFT_BASES } from "./model";

import type { Schemas } from "../../api/client";
import type { ApiError } from "../../app/api";
import type { FilterState } from "../../components/filters";
import type { Insight, LiftBasis, LiftRow } from "./model";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

const INSIGHT_PAGE_LIMIT = 200;
const MAX_INSIGHT_PAGES = 10;
const LIFT_CHECK_STALE_MS = 5 * 60_000;

export interface InsightsQuery {
  app_id?: string;
  limit: number;
  cursor?: string;
}

export interface LiftQuery {
  app_id?: string;
  os?: Schemas["Os"];
  platform?: string;
  basis?: LiftBasis;
  attribute?: string;
}

export interface LiftQueryOptions {
  basis?: LiftBasis | undefined;
  attribute?: string | undefined;
}

export interface LiftScope {
  appId: string | null;
  os: Schemas["Os"] | null;
  platform: string | null;
}

export const buildInsightsQuery = (filters: FilterState): InsightsQuery => ({
  limit: INSIGHT_PAGE_LIMIT,
  ...(filters.app === DEFAULT_FILTERS.app ? {} : { app_id: filters.app }),
});

export const buildLiftQuery = (filters: FilterState, options: LiftQueryOptions = {}): LiftQuery => ({
  ...(filters.app === DEFAULT_FILTERS.app ? {} : { app_id: filters.app }),
  ...(filters.os === "all" ? {} : { os: filters.os }),
  ...(filters.platform === DEFAULT_FILTERS.platform ? {} : { platform: filters.platform }),
  ...(options.basis === undefined ? {} : { basis: options.basis }),
  ...(options.attribute === undefined ? {} : { attribute: options.attribute }),
});

export const buildScopeLiftQuery = (scope: LiftScope, basis: LiftBasis): LiftQuery => ({
  ...(scope.appId === null ? {} : { app_id: scope.appId }),
  ...(scope.os === null ? {} : { os: scope.os }),
  ...(scope.platform === null ? {} : { platform: scope.platform }),
  basis,
});

const fetchAllInsights = async (query: InsightsQuery): Promise<Insight[]> => {
  const items: Insight[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_INSIGHT_PAGES; page += 1) {
    const result = unwrap(
      await getClient().GET("/insights", {
        params: { query: { ...query, ...(cursor === undefined ? {} : { cursor }) } },
      }),
    );
    items.push(...result.items);
    if (result.next_cursor === null) break;
    cursor = result.next_cursor;
  }
  return items;
};

export const useInsights = (filters: FilterState): UseQueryResult<Insight[], ApiError> =>
  useQuery<Insight[], ApiError>({
    queryKey: ["insights", buildInsightsQuery(filters)],
    queryFn: () => fetchAllInsights(buildInsightsQuery(filters)),
  });

const fetchLift = async (query: LiftQuery): Promise<LiftRow[]> =>
  unwrap(await getClient().GET("/lift", { params: { query } })).items;

export const useLift = (filters: FilterState, options: LiftQueryOptions = {}): UseQueryResult<LiftRow[], ApiError> =>
  useQuery<LiftRow[], ApiError>({
    queryKey: ["lift", buildLiftQuery(filters, options)],
    queryFn: () => fetchLift(buildLiftQuery(filters, options)),
  });

// Whether there is anything to read about Lift at all, whatever the filters say. The key stays apart from ["insights"],
// whose cached values a review rewrites as lists.
export const useHasLift = (): UseQueryResult<boolean, ApiError> =>
  useQuery<boolean, ApiError>({
    queryKey: ["lift", "available"],
    queryFn: async () => {
      const insights = unwrap(await getClient().GET("/insights", { params: { query: { limit: 1 } } }));
      if (insights.items.length > 0) return true;
      const pages = await Promise.all(LIFT_BASES.map((basis) => fetchLift({ basis })));
      return pages.some((rows) => rows.length > 0);
    },
    staleTime: LIFT_CHECK_STALE_MS,
  });

export const liftScopeOf = (insight: Insight): LiftScope => ({
  appId: insight.scope.app_id,
  os: insight.scope.os,
  platform: insight.scope.platform,
});

const liftEvidenceOptions = (scope: LiftScope) =>
  queryOptions<LiftRow[], ApiError>({
    queryKey: ["lift", "evidence", scope],
    queryFn: async () => {
      // The contract defaults /lift to basis=mmp, so evidence needs every basis to find platform-only rows.
      const pages = await Promise.all(LIFT_BASES.map((basis) => fetchLift(buildScopeLiftQuery(scope, basis))));
      return pages.flat();
    },
  });

export const useLiftEvidence = (scope: LiftScope): UseQueryResult<LiftRow[], ApiError> =>
  useQuery(liftEvidenceOptions(scope));

export interface InsightEvidence {
  isPending: boolean;
  rows: ReadonlyMap<string, LiftRow>;
}

// Insights of one scope share one evidence request, so a queue of many rows stays at a few requests.
export const useInsightsEvidence = (insights: readonly Insight[]): InsightEvidence => {
  const scopes = new Map(insights.map((insight) => [JSON.stringify(liftScopeOf(insight)), liftScopeOf(insight)]));
  const results = useQueries({ queries: [...scopes.values()].map(liftEvidenceOptions) });
  const loaded = results.flatMap((result) => result.data ?? []);
  const rows = new Map<string, LiftRow>();
  for (const insight of insights) {
    const row = evidenceOf(insight, loaded);
    if (row !== null) rows.set(insight.id, row);
  }
  return { isPending: results.some((result) => result.isPending), rows };
};

export interface ReviewVariables {
  id: string;
  status: Schemas["InsightReviewStatus"];
}

export const useReviewInsight = (): UseMutationResult<Insight, ApiError, ReviewVariables> => {
  const queryClient = useQueryClient();
  return useMutation<Insight, ApiError, ReviewVariables>({
    mutationFn: async ({ id, status }) =>
      unwrap(await getClient().PATCH("/insights/{id}", { params: { path: { id } }, body: { status } })),
    onSuccess: (updated) => {
      queryClient.setQueriesData<Insight[]>({ queryKey: ["insights"] }, (current) =>
        current?.map((insight) => (insight.id === updated.id ? updated : insight)),
      );
      void queryClient.invalidateQueries({ queryKey: ["insights"] });
    },
  });
};
