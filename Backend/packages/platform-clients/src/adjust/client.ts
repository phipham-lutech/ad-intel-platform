import { type AdjustAppListing, parseAdjustApps } from "./apps";
import {
  ADJUST_CURRENCY,
  ADJUST_DEFAULT_COHORT_DAYS,
  ADJUST_DIMENSIONS,
  ADJUST_FILTERS_URL,
  ADJUST_METRICS,
  ADJUST_REPORT_URL,
  ADJUST_REQUEST_TIMEOUT_MS,
  ADJUST_IAP_REVENUE_MODE,
  ADJUST_UTC_OFFSET,
  cohortMetricNames,
} from "./config";
import { AdjustPlatformError, adjustFailureOfStatus } from "./errors";
import {
  type AdjustCampaignInstalls,
  type AdjustReportRow,
  type AdjustSkanRow,
  parseAdjustCampaignInstalls,
  parseAdjustReport,
  parseAdjustSkan,
} from "./report";

import type { FetchLike } from "../http";

const SAFE_ERROR_NAME = /^[A-Za-z]{1,40}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface AdjustReportQuery {
  readonly appTokens: readonly string[];
  readonly fromDay: string;
  readonly toDay: string;
  readonly cohortDays?: readonly number[];
  readonly includeCreative?: boolean;
  readonly includeCountry?: boolean;
}

export interface AdjustRangeQuery {
  readonly appTokens: readonly string[];
  readonly fromDay: string;
  readonly toDay: string;
}

export type AdjustSkanQuery = AdjustRangeQuery;

export interface AdjustClientOptions {
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
  readonly baseUrl?: string;
  readonly filtersUrl?: string;
}

function assertQueryInputs(appTokens: readonly string[], fromDay: string, toDay: string): void {
  if (appTokens.length === 0) throw new RangeError("Cần ít nhất một Adjust app token.");
  if (!ISO_DAY.test(fromDay) || !ISO_DAY.test(toDay) || fromDay > toDay) {
    throw new RangeError("Khoảng ngày phải là YYYY-MM-DD và from <= to.");
  }
}

function networkFailure(error: unknown): AdjustPlatformError {
  const name = error instanceof Error && SAFE_ERROR_NAME.test(error.name) ? error.name : "unknown";
  return new AdjustPlatformError("ADJUST_UNAVAILABLE", { note: `lỗi mạng: ${name}` });
}

// Only read to classify the failure: the text never goes into the error, which may end up in logs or the UI.
async function errorBodyOf(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

export function reportParams(query: AdjustReportQuery): Record<string, string> {
  assertQueryInputs(query.appTokens, query.fromDay, query.toDay);
  const cohortDays = query.cohortDays ?? ADJUST_DEFAULT_COHORT_DAYS;
  const dimensions: string[] = [
    ADJUST_DIMENSIONS.day,
    ADJUST_DIMENSIONS.appToken,
    ADJUST_DIMENSIONS.os,
    ADJUST_DIMENSIONS.campaign,
  ];
  if (query.includeCreative === true) dimensions.push(ADJUST_DIMENSIONS.creative);
  if (query.includeCountry === true) dimensions.push(ADJUST_DIMENSIONS.country);
  const metrics: string[] = [
    ADJUST_METRICS.installs,
    ADJUST_METRICS.clicks,
    ADJUST_METRICS.impressions,
    ADJUST_METRICS.activeAdRevenue,
  ];
  for (const day of cohortDays) {
    const names = cohortMetricNames(day);
    metrics.push(names.adRev, names.iapRev, names.subRev);
  }
  return {
    app_token__in: query.appTokens.join(","),
    date_period: `${query.fromDay}:${query.toDay}`,
    dimensions: dimensions.join(","),
    metrics: metrics.join(","),
    utc_offset: ADJUST_UTC_OFFSET,
    iap_revenue_mode: ADJUST_IAP_REVENUE_MODE,
    currency: ADJUST_CURRENCY,
  };
}

export function skanParams(query: AdjustSkanQuery): Record<string, string> {
  assertQueryInputs(query.appTokens, query.fromDay, query.toDay);
  return {
    app_token__in: query.appTokens.join(","),
    date_period: `${query.fromDay}:${query.toDay}`,
    dimensions: [ADJUST_DIMENSIONS.day, ADJUST_DIMENSIONS.appToken, ADJUST_DIMENSIONS.campaign].join(","),
    metrics: [ADJUST_METRICS.skanInstalls, ADJUST_METRICS.skanTotalInstalls].join(","),
    utc_offset: ADJUST_UTC_OFFSET,
  };
}

// One row per app and Campaign for the whole range, not per day: a year of many apps stays a small answer.
export function campaignInstallsParams(query: AdjustRangeQuery): Record<string, string> {
  assertQueryInputs(query.appTokens, query.fromDay, query.toDay);
  return {
    app_token__in: query.appTokens.join(","),
    date_period: `${query.fromDay}:${query.toDay}`,
    dimensions: [ADJUST_DIMENSIONS.appToken, ADJUST_DIMENSIONS.campaign].join(","),
    metrics: ADJUST_METRICS.installs,
    utc_offset: ADJUST_UTC_OFFSET,
  };
}

// Client Adjust chỉ ĐỌC Report Service. API token đi ở header `Authorization`, không bao giờ vào URL hay thông báo lỗi.
export class AdjustClient {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;
  private readonly filtersUrl: string;

  constructor(options: AdjustClientOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? ADJUST_REQUEST_TIMEOUT_MS;
    this.baseUrl = options.baseUrl ?? ADJUST_REPORT_URL;
    this.filtersUrl = options.filtersUrl ?? ADJUST_FILTERS_URL;
  }

  // Only the status decides: proving a token must not depend on the shape of the apps list.
  async verifyToken(apiToken: string): Promise<void> {
    const response = await this.request(this.filtersUrl, apiToken, { required_filters: "apps" });
    await response.body?.cancel();
  }

  // Every app the API token can see, with its token and the stores it is set up for.
  async listApps(apiToken: string): Promise<AdjustAppListing[]> {
    const response = await this.request(this.filtersUrl, apiToken, { required_filters: "apps" });
    return parseAdjustApps(await this.json(response));
  }

  async fetchReport(apiToken: string, query: AdjustReportQuery): Promise<AdjustReportRow[]> {
    const body = await this.get(apiToken, reportParams(query));
    return parseAdjustReport(body, { cohortDays: query.cohortDays ?? ADJUST_DEFAULT_COHORT_DAYS });
  }

  async fetchSkan(apiToken: string, query: AdjustSkanQuery): Promise<AdjustSkanRow[]> {
    return parseAdjustSkan(await this.get(apiToken, skanParams(query)));
  }

  async fetchCampaignInstalls(apiToken: string, query: AdjustRangeQuery): Promise<AdjustCampaignInstalls[]> {
    return parseAdjustCampaignInstalls(await this.get(apiToken, campaignInstallsParams(query)));
  }

  private async get(apiToken: string, params: Record<string, string>): Promise<unknown> {
    return this.json(await this.request(this.baseUrl, apiToken, params));
  }

  private async json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note: "body không phải JSON" });
    }
  }

  private async request(baseUrl: string, apiToken: string, params: Record<string, string>): Promise<Response> {
    const url = `${baseUrl}?${new URLSearchParams(params).toString()}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw networkFailure(error);
    }
    if (!response.ok) {
      const body = response.status === 400 ? await errorBodyOf(response) : "";
      throw new AdjustPlatformError(adjustFailureOfStatus(response.status, body), { httpStatus: response.status });
    }
    return response;
  }
}
