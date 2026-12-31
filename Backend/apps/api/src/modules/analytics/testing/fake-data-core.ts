import { AnalyticsUnavailableError } from "../analytics.errors";

import type {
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
  CampaignRow,
  CreativeRow,
} from "../analytics.types";
import type { DataCoreAnalytics } from "../data-core.client";

export interface FakeDataCoreData {
  overview: AnalyticsOverview;
  campaigns: CampaignRow[];
  creatives: CreativeRow[];
  details: AnalyticsCampaignDetail[];
  // Served while app_ids is not empty; an empty scope counts nothing.
  creativeSummary?: AnalyticsCreativeSummary;
  // Served for any subject while app_ids is not empty; absent means data-core answers 404.
  dailyReport?: AnalyticsDailyReport;
  countryReport?: AnalyticsCountryReport;
  creativeDetail?: AnalyticsCreativeDetail;
  // Served while app_ids is not empty; an empty scope gets the same answer with no rows.
  attributePerformance?: AnalyticsAttributePerformance;
  // Served for an app_id inside app_ids.
  winningPattern?: AnalyticsWinningPattern;
  creativeCost?: AnalyticsCreativeCost;
}

// Stands in for data-core: honors the contract rule that an empty app_ids list means no App and serves only rows
// of the Apps it was told about. It records every query so a test can see exactly what the api sent.
export class FakeDataCore implements DataCoreAnalytics {
  readonly queries: { endpoint: string; query: unknown }[] = [];
  failing = false;
  // Simulates a data-core bug that serves rows of every App, whatever app_ids says.
  ignoresAppScope = false;

  constructor(readonly data: FakeDataCoreData) {}

  private inScope(appIds: readonly string[], appId: string): boolean {
    return this.ignoresAppScope || appIds.includes(appId);
  }

  private record(endpoint: string, query: unknown): void {
    this.queries.push({ endpoint, query });
    if (this.failing) throw new AnalyticsUnavailableError();
  }

  overview(query: AnalyticsOverviewQuery): Promise<AnalyticsOverview> {
    this.record("overview", query);
    return Promise.resolve(query.app_ids.length === 0 ? { ...this.data.overview, daily: [] } : this.data.overview);
  }

  campaignList(query: AnalyticsCampaignListQuery): Promise<AnalyticsCampaignList> {
    this.record("campaign-list", query);
    const rows = this.data.campaigns.filter(
      (row) =>
        this.inScope(query.app_ids, row.app_id) &&
        (query.os === null || row.os === query.os) &&
        (query.platform_code === null || row.platform_code === query.platform_code),
    );
    return Promise.resolve({ schema_version: 1, rows, next_cursor: null, total: rows.length });
  }

  campaignDetail(query: AnalyticsCampaignDetailQuery): Promise<AnalyticsCampaignDetail | null> {
    this.record("campaign-detail", query);
    const found = this.data.details.find(
      (detail) =>
        detail.campaign.campaign_id === query.campaign_id && this.inScope(query.app_ids, detail.campaign.app_id),
    );
    return Promise.resolve(found ?? null);
  }

  creativeList(query: AnalyticsCreativeListQuery): Promise<AnalyticsCreativeList> {
    this.record("creative-list", query);
    const rows = this.data.creatives.filter((row) => this.inScope(query.app_ids, row.app_id));
    return Promise.resolve({ schema_version: 1, rows, next_cursor: null, total: rows.length });
  }

  creativeSummary(query: AnalyticsCreativeSummaryQuery): Promise<AnalyticsCreativeSummary> {
    this.record("creative-summary", query);
    const none = { creatives: 0, ai_attributed: 0, multi_campaign: 0, latest_delivery_date: null };
    if (query.app_ids.length === 0) return Promise.resolve({ schema_version: 1, ...none });
    if (this.data.creativeSummary === undefined) throw new AnalyticsUnavailableError();
    return Promise.resolve(this.data.creativeSummary);
  }

  cohortCurve(query: AnalyticsCohortCurveQuery): Promise<AnalyticsCohortCurve> {
    this.record("cohort-curve", query);
    return Promise.resolve({ schema_version: 1, points: [] });
  }

  dailyReport(query: AnalyticsDailyReportQuery): Promise<AnalyticsDailyReport | null> {
    this.record("daily-report", query);
    return Promise.resolve(query.app_ids.length === 0 ? null : (this.data.dailyReport ?? null));
  }

  countryReport(query: AnalyticsCountryReportQuery): Promise<AnalyticsCountryReport | null> {
    this.record("country-report", query);
    return Promise.resolve(query.app_ids.length === 0 ? null : (this.data.countryReport ?? null));
  }

  creativeDetail(query: AnalyticsCreativeDetailQuery): Promise<AnalyticsCreativeDetail | null> {
    this.record("creative-detail", query);
    return Promise.resolve(query.app_ids.length === 0 ? null : (this.data.creativeDetail ?? null));
  }

  attributePerformance(query: AnalyticsAttributePerformanceQuery): Promise<AnalyticsAttributePerformance> {
    this.record("attribute-performance", query);
    const answer = this.data.attributePerformance;
    if (answer === undefined) throw new AnalyticsUnavailableError();
    return Promise.resolve(query.app_ids.length === 0 ? { ...answer, rows: [] } : answer);
  }

  winningPattern(query: AnalyticsWinningPatternQuery): Promise<AnalyticsWinningPattern | null> {
    this.record("winning-pattern", query);
    if (!this.inScope(query.app_ids, query.app_id)) return Promise.resolve(null);
    return Promise.resolve(this.data.winningPattern ?? null);
  }

  creativeCost(query: AnalyticsCreativeCostQuery): Promise<AnalyticsCreativeCost | null> {
    this.record("creative-cost", query);
    if (!this.inScope(query.app_ids, query.app_id)) return Promise.resolve(null);
    return Promise.resolve(this.data.creativeCost ?? null);
  }
}
