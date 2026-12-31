import { Logger } from "@nestjs/common";

import { AnalyticsUnavailableError } from "./analytics.errors";
import {
  AnalyticsAttributePerformance,
  AnalyticsAttributePerformanceQuery,
  AnalyticsCampaignDetail,
  AnalyticsCampaignDetailQuery,
  AnalyticsCampaignList,
  AnalyticsCampaignListQuery,
  AnalyticsCohortCurve,
  AnalyticsCohortCurveQuery,
  AnalyticsCountryReport,
  AnalyticsCountryReportQuery,
  AnalyticsCreativeCost,
  AnalyticsCreativeCostQuery,
  AnalyticsCreativeDetail,
  AnalyticsCreativeDetailQuery,
  AnalyticsCreativeList,
  AnalyticsCreativeListQuery,
  AnalyticsCreativeSummary,
  AnalyticsCreativeSummaryQuery,
  AnalyticsDailyReport,
  AnalyticsDailyReportQuery,
  AnalyticsOverview,
  AnalyticsOverviewQuery,
  AnalyticsWinningPattern,
  AnalyticsWinningPatternQuery,
} from "./analytics.types";

import type { z } from "zod";

export const DATA_CORE_ANALYTICS = Symbol("DATA_CORE_ANALYTICS");

export interface DataCoreOptions {
  // null when DATA_CORE_URL is not set: every call then answers ANALYTICS_UNAVAILABLE instead of crashing the boot.
  baseUrl: string | null;
  token: string | null;
  timeoutMs: number;
}

// The read side of data-core (ADR 0001): every number the dashboard shows comes from these calls. The api sends the
// App Scope it resolved and relays the answer; it never combines or divides what comes back.
export interface DataCoreAnalytics {
  overview(query: AnalyticsOverviewQuery): Promise<AnalyticsOverview>;
  campaignList(query: AnalyticsCampaignListQuery): Promise<AnalyticsCampaignList>;
  // null when data-core has no such Campaign inside the given App Scope.
  campaignDetail(query: AnalyticsCampaignDetailQuery): Promise<AnalyticsCampaignDetail | null>;
  creativeList(query: AnalyticsCreativeListQuery): Promise<AnalyticsCreativeList>;
  creativeSummary(query: AnalyticsCreativeSummaryQuery): Promise<AnalyticsCreativeSummary>;
  cohortCurve(query: AnalyticsCohortCurveQuery): Promise<AnalyticsCohortCurve>;
  // null when data-core has no such Campaign or Creative inside the given App Scope.
  dailyReport(query: AnalyticsDailyReportQuery): Promise<AnalyticsDailyReport | null>;
  countryReport(query: AnalyticsCountryReportQuery): Promise<AnalyticsCountryReport | null>;
  creativeDetail(query: AnalyticsCreativeDetailQuery): Promise<AnalyticsCreativeDetail | null>;
  attributePerformance(query: AnalyticsAttributePerformanceQuery): Promise<AnalyticsAttributePerformance>;
  // null when app_id is not inside app_ids.
  winningPattern(query: AnalyticsWinningPatternQuery): Promise<AnalyticsWinningPattern | null>;
  // null when app_id is not inside app_ids.
  creativeCost(query: AnalyticsCreativeCostQuery): Promise<AnalyticsCreativeCost | null>;
}

type Fetch = typeof fetch;

interface Endpoint<Q extends z.ZodType, R extends z.ZodType> {
  path: string;
  query: Q;
  response: R;
}

const ENDPOINTS = {
  overview: { path: "overview", query: AnalyticsOverviewQuery, response: AnalyticsOverview },
  campaignList: { path: "campaign-list", query: AnalyticsCampaignListQuery, response: AnalyticsCampaignList },
  campaignDetail: { path: "campaign-detail", query: AnalyticsCampaignDetailQuery, response: AnalyticsCampaignDetail },
  creativeList: { path: "creative-list", query: AnalyticsCreativeListQuery, response: AnalyticsCreativeList },
  creativeSummary: {
    path: "creative-summary",
    query: AnalyticsCreativeSummaryQuery,
    response: AnalyticsCreativeSummary,
  },
  cohortCurve: { path: "cohort-curve", query: AnalyticsCohortCurveQuery, response: AnalyticsCohortCurve },
  dailyReport: { path: "daily-report", query: AnalyticsDailyReportQuery, response: AnalyticsDailyReport },
  countryReport: { path: "country-report", query: AnalyticsCountryReportQuery, response: AnalyticsCountryReport },
  creativeDetail: { path: "creative-detail", query: AnalyticsCreativeDetailQuery, response: AnalyticsCreativeDetail },
  attributePerformance: {
    path: "attribute-performance",
    query: AnalyticsAttributePerformanceQuery,
    response: AnalyticsAttributePerformance,
  },
  winningPattern: { path: "winning-pattern", query: AnalyticsWinningPatternQuery, response: AnalyticsWinningPattern },
  creativeCost: { path: "creative-cost", query: AnalyticsCreativeCostQuery, response: AnalyticsCreativeCost },
} as const;

type Outcome<R> = { kind: "ok"; value: R } | { kind: "not-found" };

export class HttpDataCoreAnalytics implements DataCoreAnalytics {
  private readonly logger = new Logger("DataCoreAnalytics");

  constructor(
    private readonly options: DataCoreOptions,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  overview(query: AnalyticsOverviewQuery): Promise<AnalyticsOverview> {
    return this.callOrFail(ENDPOINTS.overview, query);
  }

  campaignList(query: AnalyticsCampaignListQuery): Promise<AnalyticsCampaignList> {
    return this.callOrFail(ENDPOINTS.campaignList, query);
  }

  campaignDetail(query: AnalyticsCampaignDetailQuery): Promise<AnalyticsCampaignDetail | null> {
    return this.callOrNull(ENDPOINTS.campaignDetail, query);
  }

  creativeList(query: AnalyticsCreativeListQuery): Promise<AnalyticsCreativeList> {
    return this.callOrFail(ENDPOINTS.creativeList, query);
  }

  creativeSummary(query: AnalyticsCreativeSummaryQuery): Promise<AnalyticsCreativeSummary> {
    return this.callOrFail(ENDPOINTS.creativeSummary, query);
  }

  cohortCurve(query: AnalyticsCohortCurveQuery): Promise<AnalyticsCohortCurve> {
    return this.callOrFail(ENDPOINTS.cohortCurve, query);
  }

  dailyReport(query: AnalyticsDailyReportQuery): Promise<AnalyticsDailyReport | null> {
    return this.callOrNull(ENDPOINTS.dailyReport, query);
  }

  countryReport(query: AnalyticsCountryReportQuery): Promise<AnalyticsCountryReport | null> {
    return this.callOrNull(ENDPOINTS.countryReport, query);
  }

  creativeDetail(query: AnalyticsCreativeDetailQuery): Promise<AnalyticsCreativeDetail | null> {
    return this.callOrNull(ENDPOINTS.creativeDetail, query);
  }

  attributePerformance(query: AnalyticsAttributePerformanceQuery): Promise<AnalyticsAttributePerformance> {
    return this.callOrFail(ENDPOINTS.attributePerformance, query);
  }

  winningPattern(query: AnalyticsWinningPatternQuery): Promise<AnalyticsWinningPattern | null> {
    return this.callOrNull(ENDPOINTS.winningPattern, query);
  }

  creativeCost(query: AnalyticsCreativeCostQuery): Promise<AnalyticsCreativeCost | null> {
    return this.callOrNull(ENDPOINTS.creativeCost, query);
  }

  private async callOrNull<Q extends z.ZodType, R extends z.ZodType>(
    endpoint: Endpoint<Q, R>,
    query: z.input<Q>,
  ): Promise<z.output<R> | null> {
    const outcome = await this.call(endpoint, query, true);
    return outcome.kind === "ok" ? outcome.value : null;
  }

  private async callOrFail<Q extends z.ZodType, R extends z.ZodType>(
    endpoint: Endpoint<Q, R>,
    query: z.input<Q>,
  ): Promise<z.output<R>> {
    const outcome = await this.call(endpoint, query, false);
    if (outcome.kind === "ok") return outcome.value;
    return this.fail(endpoint.path, "unexpected 404");
  }

  private async call<Q extends z.ZodType, R extends z.ZodType>(
    endpoint: Endpoint<Q, R>,
    query: z.input<Q>,
    notFoundIsAnswer: boolean,
  ): Promise<Outcome<z.output<R>>> {
    const { baseUrl, token, timeoutMs } = this.options;
    if (baseUrl === null) return this.fail(endpoint.path, "DATA_CORE_URL is not set");
    const body = endpoint.query.safeParse(query);
    if (!body.success) return this.fail(endpoint.path, `query breaks the contract at ${describePath(body.error)}`);

    let response: Response;
    try {
      response = await this.fetchFn(`${baseUrl}/internal/analytics/${endpoint.path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(body.data),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return this.fail(endpoint.path, error instanceof Error ? `${error.name}: ${error.message}` : "request failed");
    }

    if (response.status === 404 && notFoundIsAnswer) return { kind: "not-found" };
    if (!response.ok) return this.fail(endpoint.path, `data-core answered ${String(response.status)}`);

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return this.fail(endpoint.path, "response is not JSON");
    }
    const parsed = endpoint.response.safeParse(payload);
    if (!parsed.success)
      return this.fail(endpoint.path, `response breaks the contract at ${describePath(parsed.error)}`);
    return { kind: "ok", value: parsed.data };
  }

  private fail(path: string, reason: string): never {
    this.logger.error(`analytics/${path}: ${reason}`);
    throw new AnalyticsUnavailableError();
  }
}

function describePath(error: z.ZodError): string {
  const path = error.issues[0]?.path.map(String).join(".");
  return path === undefined || path === "" ? "body" : path;
}
