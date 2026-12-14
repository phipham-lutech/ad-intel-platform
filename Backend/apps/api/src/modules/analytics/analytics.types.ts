import {
  analyticsCampaignDetailV1,
  analyticsCampaignListV1,
  analyticsCohortCurveV1,
  analyticsCreativeListV1,
  analyticsOverviewV1,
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
export const AnalyticsCohortCurveQuery = analyticsCohortCurveV1.AnalyticsCohortCurveQuery;
export const AnalyticsCohortCurve = analyticsCohortCurveV1.AnalyticsCohortCurve;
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
export type AnalyticsCohortCurveQuery = analyticsCohortCurveV1.AnalyticsCohortCurveQuery;
export type AnalyticsCohortCurve = analyticsCohortCurveV1.AnalyticsCohortCurve;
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
