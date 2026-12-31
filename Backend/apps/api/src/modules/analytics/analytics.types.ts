import {
  analyticsAttributePerformanceV1,
  analyticsCampaignDetailV1,
  analyticsCampaignListV1,
  analyticsCohortCurveV1,
  analyticsCountryReportV1,
  analyticsCreativeDetailV1,
  analyticsCreativeListV1,
  analyticsCreativeSummaryV1,
  analyticsCreativeCostV1,
  analyticsDailyReportV1,
  analyticsOverviewV1,
  analyticsWinningPatternV1,
  commonV1,
} from "@adintel/contracts";

// Names of the analytics-*.v1 contract (Backend/contracts/schemas), one place so the rest of the module reads like
// the contract does.
export const AnalyticsOverviewQuery = analyticsOverviewV1.AnalyticsOverviewQuery;
export const AnalyticsOverview = analyticsOverviewV1.AnalyticsOverview;
export const AnalyticsCampaignListQuery = analyticsCampaignListV1.AnalyticsCampaignListQuery;
export const AnalyticsCampaignList = analyticsCampaignListV1.AnalyticsCampaignList;
export const AnalyticsCampaignDetailQuery = analyticsCampaignDetailV1.AnalyticsCampaignDetailQuery;
export const AnalyticsCampaignDetail = analyticsCampaignDetailV1.AnalyticsCampaignDetail;
export const AnalyticsCreativeListQuery = analyticsCreativeListV1.AnalyticsCreativeListQuery;
export const AnalyticsCreativeList = analyticsCreativeListV1.AnalyticsCreativeList;
export const AnalyticsCreativeSummaryQuery = analyticsCreativeSummaryV1.AnalyticsCreativeSummaryQuery;
export const AnalyticsCreativeSummary = analyticsCreativeSummaryV1.AnalyticsCreativeSummary;
export const AnalyticsCohortCurveQuery = analyticsCohortCurveV1.AnalyticsCohortCurveQuery;
export const AnalyticsCohortCurve = analyticsCohortCurveV1.AnalyticsCohortCurve;
export const AnalyticsDailyReportQuery = analyticsDailyReportV1.AnalyticsDailyReportQuery;
export const AnalyticsDailyReport = analyticsDailyReportV1.AnalyticsDailyReport;
export const AnalyticsCountryReportQuery = analyticsCountryReportV1.AnalyticsCountryReportQuery;
export const AnalyticsCountryReport = analyticsCountryReportV1.AnalyticsCountryReport;
export const AnalyticsCreativeDetailQuery = analyticsCreativeDetailV1.AnalyticsCreativeDetailQuery;
export const AnalyticsCreativeDetail = analyticsCreativeDetailV1.AnalyticsCreativeDetail;
export const AnalyticsAttributePerformanceQuery = analyticsAttributePerformanceV1.AnalyticsAttributePerformanceQuery;
export const AnalyticsAttributePerformance = analyticsAttributePerformanceV1.AnalyticsAttributePerformance;
export const AnalyticsWinningPatternQuery = analyticsWinningPatternV1.AnalyticsWinningPatternQuery;
export const AnalyticsWinningPattern = analyticsWinningPatternV1.AnalyticsWinningPattern;
export const RankingMetric = analyticsWinningPatternV1.RankingMetric;
export const AnalyticsCreativeCostQuery = analyticsCreativeCostV1.AnalyticsCreativeCostQuery;
export const AnalyticsCreativeCost = analyticsCreativeCostV1.AnalyticsCreativeCost;
export const CreativeAttribute = commonV1.CreativeAttribute;
export const AttributeValue = commonV1.AttributeValue;

export type AnalyticsOverviewQuery = analyticsOverviewV1.AnalyticsOverviewQuery;
export type AnalyticsOverview = analyticsOverviewV1.AnalyticsOverview;
export type AnalyticsCampaignListQuery = analyticsCampaignListV1.AnalyticsCampaignListQuery;
export type AnalyticsCampaignList = analyticsCampaignListV1.AnalyticsCampaignList;
export type CampaignRow = analyticsCampaignListV1.CampaignRow;
export type AnalyticsCampaignDetailQuery = analyticsCampaignDetailV1.AnalyticsCampaignDetailQuery;
export type AnalyticsCampaignDetail = analyticsCampaignDetailV1.AnalyticsCampaignDetail;
export type AnalyticsCreativeListQuery = analyticsCreativeListV1.AnalyticsCreativeListQuery;
export type AnalyticsCreativeList = analyticsCreativeListV1.AnalyticsCreativeList;
export type CreativeRow = analyticsCreativeListV1.CreativeRow;
export type AnalyticsCreativeSummaryQuery = analyticsCreativeSummaryV1.AnalyticsCreativeSummaryQuery;
export type AnalyticsCreativeSummary = analyticsCreativeSummaryV1.AnalyticsCreativeSummary;
export type AnalyticsCohortCurveQuery = analyticsCohortCurveV1.AnalyticsCohortCurveQuery;
export type AnalyticsCohortCurve = analyticsCohortCurveV1.AnalyticsCohortCurve;
export type AnalyticsDailyReportQuery = analyticsDailyReportV1.AnalyticsDailyReportQuery;
export type AnalyticsDailyReport = analyticsDailyReportV1.AnalyticsDailyReport;
export type Measure = analyticsDailyReportV1.Measure;
export type InternalRevenueSplit = analyticsDailyReportV1.RevenueSplit;
export type InternalDailyFigures = analyticsDailyReportV1.DailyFigures;
export type InternalFreshness = analyticsDailyReportV1.Freshness;
export type AnalyticsCountryReportQuery = analyticsCountryReportV1.AnalyticsCountryReportQuery;
export type AnalyticsCountryReport = analyticsCountryReportV1.AnalyticsCountryReport;
export type InternalCountryFigures = analyticsCountryReportV1.CountryFigures;
export type AnalyticsCreativeDetailQuery = analyticsCreativeDetailV1.AnalyticsCreativeDetailQuery;
export type AnalyticsCreativeDetail = analyticsCreativeDetailV1.AnalyticsCreativeDetail;
export type AnalyticsAttributePerformanceQuery = analyticsAttributePerformanceV1.AnalyticsAttributePerformanceQuery;
export type AnalyticsAttributePerformance = analyticsAttributePerformanceV1.AnalyticsAttributePerformance;
export type InternalAttributeFigures = analyticsAttributePerformanceV1.AttributeFigures;
export type AnalyticsWinningPatternQuery = analyticsWinningPatternV1.AnalyticsWinningPatternQuery;
export type AnalyticsWinningPattern = analyticsWinningPatternV1.AnalyticsWinningPattern;
export type InternalHookSpread = analyticsWinningPatternV1.HookSpread;
export type RankingMetric = analyticsWinningPatternV1.RankingMetric;
export type AnalyticsCreativeCostQuery = analyticsCreativeCostV1.AnalyticsCreativeCostQuery;
export type AnalyticsCreativeCost = analyticsCreativeCostV1.AnalyticsCreativeCost;
export type InternalCostCreative = analyticsCreativeCostV1.CostCreative;
export type Gates = commonV1.Gates;
export type CohortAge = commonV1.CohortAge;
export type CreativeAttribute = commonV1.CreativeAttribute;

// The shape of a response DTO as a plain object. The DTO classes only describe the OpenAPI document; a handler returns
// data, not an instance of them.
export type Plain<T> = T extends readonly (infer U)[]
  ? Plain<U>[]
  : T extends object
    ? { [K in keyof T]: Plain<T[K]> }
    : T;
