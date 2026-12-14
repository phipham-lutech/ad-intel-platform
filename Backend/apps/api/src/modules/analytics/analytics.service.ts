import { Inject, Injectable, Logger } from "@nestjs/common";

import { AnalyticsUnavailableError, CampaignNotFoundError } from "./analytics.errors";
import { mapCampaignDetail, mapCampaignPage, mapCreativePage, mapOverview } from "./analytics.mapper";
import {
  campaignDetailQuerySchema,
  campaignListQuerySchema,
  creativeListQuerySchema,
  DEFAULT_RANGE_DAYS,
  overviewQuerySchema,
  parseCampaignId,
  parseQuery,
  PRIMARY_COHORT_AGE,
  reportingToday,
  shiftDate,
} from "./analytics.queries";
import { ANALYTICS_READ_REPOSITORY } from "./analytics.repository";
import { DATA_CORE_ANALYTICS } from "./data-core.client";

import type { CampaignListQueryInput, CreativeListQueryInput } from "./analytics.queries";
import type { AnalyticsReadRepository } from "./analytics.repository";
import type { AnalyticsCampaignListQuery, AnalyticsCreativeListQuery, Plain } from "./analytics.types";
import type { DataCoreAnalytics } from "./data-core.client";
import type { CursorPage } from "../../openapi/contract/common.dto";
import type { CampaignDetail, CampaignRow, CreativeRow, Overview } from "../../openapi/contract/evaluation.dto";
import type { AppScope } from "../iam/rbac/app-scope";

export const ANALYTICS_CLOCK = Symbol("ANALYTICS_CLOCK");

const CAMPAIGN_SORT = {
  spend: "spend_usd",
  cpi: "cpi",
  roas_d7: "roas",
  score: "score",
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
    const answer = await this.core.overview({
      app_ids: await this.allowedAppIds(scope, query.app),
      os: query.os === "all" ? null : query.os,
      platform_code: query.platform ?? null,
      range: { from: query.from, to: query.to },
      cohort_age: PRIMARY_COHORT_AGE,
    });
    return mapOverview(answer);
  }

  async listCampaigns(scope: AppScope, rawQuery: unknown): Promise<CursorPage<Plain<CampaignRow>>> {
    const query = parseQuery(campaignListQuerySchema, rawQuery);
    const appIds = await this.allowedAppIds(scope, query.app_id);
    const answer = await this.core.campaignList({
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
    });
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
    const answer = await this.core.creativeList({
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
    });
    this.assertInScope(
      "creative-list",
      appIds,
      answer.rows.map((row) => row.app_id),
    );
    const facts = await this.repository.creativeFacts([...new Set(answer.rows.map((row) => row.creative_id))]);
    return mapCreativePage(answer, facts);
  }
}
