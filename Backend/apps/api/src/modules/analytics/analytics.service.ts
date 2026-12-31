import { Inject, Injectable, Logger } from "@nestjs/common";

import { AnalyticsReadCache } from "./analytics-read.cache";
import {
  AnalyticsUnavailableError,
  AppNotFoundError,
  CampaignNotFoundError,
  CreativeNotFoundError,
} from "./analytics.errors";
import {
  mapCampaignDetail,
  mapCampaignPage,
  mapCreativePage,
  mapCreativeSummary,
  mapOverview,
} from "./analytics.mapper";
import {
  attributePerformanceQuerySchema,
  campaignDetailQuerySchema,
  campaignListQuerySchema,
  creativeListQuerySchema,
  creativeSummaryQuerySchema,
  DEFAULT_RANGE_DAYS,
  overviewQuerySchema,
  parseCampaignId,
  parseQuery,
  PRIMARY_COHORT_AGE,
  reportingToday,
  shiftDate,
  creativeCostQuerySchema,
  winningPatternQuerySchema,
} from "./analytics.queries";
import { ANALYTICS_READ_REPOSITORY } from "./analytics.repository";
import { mapCreativeAnalytics } from "./creative-analytics.mapper";
import { mapAttributePerformance, mapCreativeCost, mapWinningPattern } from "./creative-intelligence.mapper";
import { DATA_CORE_ANALYTICS } from "./data-core.client";
import { mapCountryReport, mapDailyReport } from "./report.mapper";

import type { CampaignListQueryInput, CreativeListQueryInput } from "./analytics.queries";
import type { AnalyticsReadRepository } from "./analytics.repository";
import type {
  AnalyticsCampaignListQuery,
  AnalyticsCreativeListQuery,
  AnalyticsCreativeSummaryQuery,
  AnalyticsOverviewQuery,
  Plain,
} from "./analytics.types";
import type { CreativeAnalytics } from "./creative-analytics.mapper";
import type { DataCoreAnalytics } from "./data-core.client";
import type { CursorPage } from "../../openapi/contract/common.dto";
import type {
  AttributePerformance,
  CreativeCost,
  WinningPattern,
} from "../../openapi/contract/creative-intelligence.dto";
import type {
  CampaignDetail,
  CampaignRow,
  CreativeRow,
  CreativeSummary,
  Overview,
} from "../../openapi/contract/evaluation.dto";
import type { CountryReport, DailyReport } from "../../openapi/contract/report.dto";
import type { AppScope } from "../iam/rbac/app-scope";

export const ANALYTICS_CLOCK = Symbol("ANALYTICS_CLOCK");

const CAMPAIGN_SORT = {
  spend: "spend_usd",
  cpi: "cpi",
  roas_d7: "roas",
  score: "score",
  opportunity: "opportunity",
  name: "name",
} as const satisfies Record<CampaignListQueryInput["sort"], AnalyticsCampaignListQuery["sort"]["field"]>;

const CREATIVE_SORT = {
  spend: "spend_usd",
  ipm: "ipm",
  hook_rate: "hook_rate",
  score: "score",
  name: "display_name",
} as const satisfies Record<CreativeListQueryInput["sort"], AnalyticsCreativeListQuery["sort"]["field"]>;

// Permission is checked by the route; this service applies the App Scope and relays to data-core. It reads names and
// ids from Postgres to dress the answer, and never works out a metric (ADR 0001).
@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);

  constructor(
    @Inject(DATA_CORE_ANALYTICS) private readonly core: DataCoreAnalytics,
    @Inject(ANALYTICS_READ_REPOSITORY) private readonly repository: AnalyticsReadRepository,
    @Inject(ANALYTICS_CLOCK) private readonly now: () => Date,
    private readonly reads: AnalyticsReadCache,
  ) {}

  // The Apps data-core may read for this request. An App the caller did not ask for, or may not see, is simply absent:
  // data-core treats an empty list as "no App" and returns no rows, so a request for a foreign App gets an empty page.
  private async allowedAppIds(scope: AppScope, requested: string | undefined): Promise<string[]> {
    const assigned = scope.isAll ? await this.repository.allAppIds() : [...scope.appIds];
    return requested === undefined ? assigned : assigned.filter((appId) => appId === requested);
  }

  // data-core is trusted to honour app_ids, but a row of an App outside the scope must never reach the caller. Dropping
  // it would leave a short page with a wrong cursor, so the whole answer is refused as a contract break.
  private assertInScope(endpoint: string, allowed: readonly string[], appIds: readonly string[]): void {
    const foreign = appIds.filter((appId) => !allowed.includes(appId));
    if (foreign.length === 0) return;
    this.logger.error(
      `data-core ${endpoint} returned rows of Apps outside app_ids: ${[...new Set(foreign)].join(", ")}`,
    );
    throw new AnalyticsUnavailableError();
  }

  async overview(scope: AppScope, rawQuery: unknown): Promise<Plain<Overview>> {
    const query = parseQuery(overviewQuerySchema, rawQuery);
    const request: AnalyticsOverviewQuery = {
      app_ids: await this.allowedAppIds(scope, query.app),
      os: query.os === "all" ? null : query.os,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
      cohort_age: PRIMARY_COHORT_AGE,
    };
    return mapOverview(await this.reads.load("overview", request, () => this.core.overview(request)));
  }

  async listCampaigns(scope: AppScope, rawQuery: unknown): Promise<CursorPage<Plain<CampaignRow>>> {
    const query = parseQuery(campaignListQuerySchema, rawQuery);
    const appIds = await this.allowedAppIds(scope, query.app_id);
    const request: AnalyticsCampaignListQuery = {
      app_ids: appIds,
      os: query.os ?? null,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
      cohort_age: PRIMARY_COHORT_AGE,
      label: query.label ?? null,
      search: query.q ?? null,
      sort: { field: CAMPAIGN_SORT[query.sort], order: query.order },
      cursor: query.cursor ?? null,
      limit: query.limit,
    };
    const answer = await this.reads.load("campaign-list", request, () => this.core.campaignList(request));
    this.assertInScope(
      "campaign-list",
      appIds,
      answer.rows.map((row) => row.app_id),
    );
    const appNames = await this.repository.appNames([...new Set(answer.rows.map((row) => row.app_id))]);
    return mapCampaignPage(answer, appNames);
  }

  async getCampaign(scope: AppScope, rawId: string, rawQuery: unknown): Promise<Plain<CampaignDetail>> {
    const query = parseQuery(campaignDetailQuerySchema, rawQuery);
    const campaignId = parseCampaignId(rawId);
    if (campaignId === null) throw new CampaignNotFoundError();
    // Postgres answers "not found" for a Campaign outside the App Scope, the same as for one that does not exist.
    const header = await this.repository.findCampaign(scope, campaignId);
    if (header === null) throw new CampaignNotFoundError();

    const to = query.to ?? reportingToday(this.now());
    const from = query.from ?? shiftDate(to, 1 - DEFAULT_RANGE_DAYS);
    const answer = await this.core.campaignDetail({
      app_ids: await this.allowedAppIds(scope, undefined),
      campaign_id: campaignId,
      range: { from, to },
      cohort_age: PRIMARY_COHORT_AGE,
    });
    if (answer === null) throw new CampaignNotFoundError();
    this.assertInScope("campaign-detail", [header.appId], [answer.campaign.app_id]);

    const [appNames, weights, recommendation, creativeFacts] = await Promise.all([
      this.repository.appNames([answer.campaign.app_id]),
      answer.evaluation === null
        ? Promise.resolve(null)
        : this.repository.formulaWeights(answer.evaluation.formula_version_id),
      answer.evaluation === null ? Promise.resolve(null) : this.repository.latestCampaignRecommendation(campaignId),
      this.repository.creativeFacts(answer.creatives.map((creative) => creative.creative_id)),
    ]);
    return mapCampaignDetail(answer, {
      adAccountId: header.adAccountId,
      externalId: header.externalId,
      appName: appNames.get(answer.campaign.app_id) ?? null,
      weights,
      recommendation,
      creativeFacts,
    });
  }

  async listCreatives(scope: AppScope, rawQuery: unknown): Promise<CursorPage<Plain<CreativeRow>>> {
    const query = parseQuery(creativeListQuerySchema, rawQuery);
    const appIds = await this.allowedAppIds(scope, query.app_id);
    const request: AnalyticsCreativeListQuery = {
      app_ids: appIds,
      os: query.os ?? null,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
      cohort_age: PRIMARY_COHORT_AGE,
      label: query.label ?? null,
      attributes:
        query.attribute === undefined || query.attribute_value === undefined
          ? []
          : [{ attribute: query.attribute, value: query.attribute_value }],
      search: query.q ?? null,
      sort: { field: CREATIVE_SORT[query.sort], order: query.order },
      cursor: query.cursor ?? null,
      limit: query.limit,
    };
    const answer = await this.reads.load("creative-list", request, () => this.core.creativeList(request));
    this.assertInScope(
      "creative-list",
      appIds,
      answer.rows.map((row) => row.app_id),
    );
    const facts = await this.repository.creativeFacts([...new Set(answer.rows.map((row) => row.creative_id))]);
    return mapCreativePage(answer, facts);
  }

  // Counts every Creative of the filters, which a page of the list cannot.
  async creativeSummary(scope: AppScope, rawQuery: unknown): Promise<Plain<CreativeSummary>> {
    const query = parseQuery(creativeSummaryQuerySchema, rawQuery);
    const request: AnalyticsCreativeSummaryQuery = {
      app_ids: await this.allowedAppIds(scope, query.app_id),
      os: query.os ?? null,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
    };
    return mapCreativeSummary(
      await this.reads.load("creative-summary", request, () => this.core.creativeSummary(request)),
    );
  }

  // The range of a detail read: the one asked for, or DEFAULT_RANGE_DAYS ending today (UTC+7).
  private detailRange(rawQuery: unknown): { from: string; to: string } {
    const query = parseQuery(campaignDetailQuerySchema, rawQuery);
    const to = query.to ?? reportingToday(this.now());
    return { from: query.from ?? shiftDate(to, 1 - DEFAULT_RANGE_DAYS), to };
  }

  private async visibleCampaign(scope: AppScope, rawId: string): Promise<string> {
    const campaignId = parseCampaignId(rawId);
    if (campaignId === null || (await this.repository.findCampaign(scope, campaignId)) === null) {
      throw new CampaignNotFoundError();
    }
    return campaignId;
  }

  private async visibleCreative(scope: AppScope, rawId: string): Promise<string> {
    const creativeId = parseCampaignId(rawId);
    if (creativeId === null || !(await this.repository.creativeVisible(scope, creativeId))) {
      throw new CreativeNotFoundError();
    }
    return creativeId;
  }

  async campaignDaily(scope: AppScope, rawId: string, rawQuery: unknown): Promise<Plain<DailyReport>> {
    const range = this.detailRange(rawQuery);
    const campaignId = await this.visibleCampaign(scope, rawId);
    const answer = await this.core.dailyReport({
      app_ids: await this.allowedAppIds(scope, undefined),
      level: "campaign",
      subject_id: campaignId,
      range,
    });
    if (answer === null) throw new CampaignNotFoundError();
    return mapDailyReport(answer);
  }

  async campaignCountries(scope: AppScope, rawId: string, rawQuery: unknown): Promise<Plain<CountryReport>> {
    const range = this.detailRange(rawQuery);
    const campaignId = await this.visibleCampaign(scope, rawId);
    const answer = await this.core.countryReport({
      app_ids: await this.allowedAppIds(scope, undefined),
      campaign_id: campaignId,
      range,
    });
    if (answer === null) throw new CampaignNotFoundError();
    return mapCountryReport(answer);
  }

  async creativeDaily(scope: AppScope, rawId: string, rawQuery: unknown): Promise<Plain<DailyReport>> {
    const range = this.detailRange(rawQuery);
    const creativeId = await this.visibleCreative(scope, rawId);
    const answer = await this.core.dailyReport({
      app_ids: await this.allowedAppIds(scope, undefined),
      level: "creative",
      subject_id: creativeId,
      range,
    });
    if (answer === null) throw new CreativeNotFoundError();
    return mapDailyReport(answer);
  }

  // The analytics part of GET /creatives/{id}; the caller has already checked the Creative is visible.
  async creativeAnalytics(scope: AppScope, creativeId: string, rawQuery: unknown): Promise<CreativeAnalytics> {
    const range = this.detailRange(rawQuery);
    const appIds = await this.allowedAppIds(scope, undefined);
    const answer = await this.core.creativeDetail({ app_ids: appIds, creative_id: creativeId, range });
    if (answer === null) throw new CreativeNotFoundError();
    this.assertInScope(
      "creative-detail",
      appIds,
      answer.campaigns.map((campaign) => campaign.app_id),
    );
    const appNames = await this.repository.appNames([...new Set(answer.campaigns.map((row) => row.app_id))]);
    return mapCreativeAnalytics(answer, appNames);
  }

  // Attribute Performance over the Apps of the scope (or the one asked for, if the user may see it).
  async attributePerformance(scope: AppScope, rawQuery: unknown): Promise<Plain<AttributePerformance>> {
    const query = parseQuery(attributePerformanceQuerySchema, rawQuery);
    const answer = await this.core.attributePerformance({
      app_ids: await this.allowedAppIds(scope, query.app_id),
      os: query.os ?? null,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
      cohort_age: query.cohort_age,
      attribute: query.attribute ?? null,
    });
    return mapAttributePerformance(answer, {
      app_id: query.app_id ?? null,
      os: query.os ?? null,
      platform: query.platform ?? null,
      from: query.from,
      to: query.to,
      cohort_age: query.cohort_age,
      attribute: query.attribute ?? null,
    });
  }

  // Winning Pattern of one App. An App outside the scope is "not found", the same as one that does not exist.
  async winningPattern(scope: AppScope, rawId: string, rawQuery: unknown): Promise<Plain<WinningPattern>> {
    const query = parseQuery(winningPatternQuerySchema, rawQuery);
    const appId = parseCampaignId(rawId);
    const appIds = appId === null ? [] : await this.allowedAppIds(scope, appId);
    if (appId === null || appIds.length === 0) throw new AppNotFoundError();
    const answer = await this.core.winningPattern({
      app_ids: appIds,
      app_id: appId,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
      cohort_age: query.cohort_age,
      ranking: query.ranking,
      min_spend_usd: query.min_spend,
    });
    if (answer === null) throw new AppNotFoundError();
    return mapWinningPattern(answer, {
      appId,
      platform: query.platform ?? null,
      from: query.from,
      to: query.to,
      minSpend: query.min_spend,
    });
  }

  // Creative Cost of one App, by the installs of one Ad Platform (ADR 0020).
  async creativeCost(scope: AppScope, rawId: string, rawQuery: unknown): Promise<Plain<CreativeCost>> {
    const query = parseQuery(creativeCostQuerySchema, rawQuery);
    const appId = parseCampaignId(rawId);
    const appIds = appId === null ? [] : await this.allowedAppIds(scope, appId);
    if (appId === null || appIds.length === 0) throw new AppNotFoundError();
    const answer = await this.core.creativeCost({
      app_ids: appIds,
      app_id: appId,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
      min_spend_usd: query.min_spend,
    });
    if (answer === null) throw new AppNotFoundError();
    return mapCreativeCost(answer, { appId, from: query.from, to: query.to, minSpend: query.min_spend });
  }
}
