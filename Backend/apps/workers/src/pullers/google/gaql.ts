import { assertCalendarDate, type LocalDateWindow } from "./reporting-window";

// Only counts and money in micros. Rates (ctr, average_cpc, ...) are formulas that live in data-core (ADR 0001), so
// the query never asks the platform for one.
// UNVERIFIED(SPK-001): the install split (click-through vs view-through) and video metrics for Google are not pulled
export const ATOMIC_DELIVERY_METRICS = ["cost_micros", "impressions", "clicks"] as const;

// UNVERIFIED(SPK-001): GAQL field names and segments.hour semantics for ad level hourly delivery
const DELIVERY_KEYS = ["campaign.id", "ad_group_ad.ad.id", "segments.date"] as const;

function deliverySelect(withHour: boolean): string {
  const metrics = ATOMIC_DELIVERY_METRICS.map((name) => `metrics.${name}`);
  return [...DELIVERY_KEYS, ...(withHour ? ["segments.hour"] : []), ...metrics].join(", ");
}

// The dates are Ad Account local dates: Google reports `segments.date` and `segments.hour` in the account time zone.
export function hourlyDeliveryQuery(window: LocalDateWindow): string {
  return `SELECT ${deliverySelect(true)} FROM ad_group_ad WHERE ${between(window.from, window.to)}`;
}

function between(from: string, to: string): string {
  return `segments.date BETWEEN '${assertCalendarDate(from)}' AND '${assertCalendarDate(to)}'`;
}

function onDays(from: string, to: string): string {
  return from === to ? `segments.date = '${assertCalendarDate(to)}'` : between(from, to);
}

// The day totals of `date`, or of every day from `from` to `date`: Google counts either as one operation.
export function dailyDeliveryQuery(date: string, from = date): string {
  return `SELECT ${deliverySelect(false)} FROM ad_group_ad WHERE ${onDays(from, date)}`;
}

// Where the user was, which is also how Adjust tells the country of an install. Google has no country at the ad level.
// Checked on 2026-12-25 with live accounts: per campaign the rows add up to the day total, but for a few impressions.
export function countryDeliveryQuery(date: string, from = date): string {
  const fields = [
    "campaign.id",
    "segments.date",
    "user_location_view.country_criterion_id",
    "user_location_view.targeting_location",
    ...ATOMIC_DELIVERY_METRICS.map((name) => `metrics.${name}`),
  ];
  return `SELECT ${fields.join(", ")} FROM user_location_view WHERE ${onDays(from, date)}`;
}

// Asked by id and not by target_type: Google files Taiwan, Hong Kong or Puerto Rico under "Region", not "Country".
export function countryConstantsQuery(criterionIds: readonly string[]): string {
  if (criterionIds.length === 0 || !criterionIds.every((id) => /^\d+$/.test(id))) {
    throw new RangeError("country criterion ids must be numbers");
  }
  return (
    "SELECT geo_target_constant.id, geo_target_constant.country_code FROM geo_target_constant " +
    `WHERE geo_target_constant.id IN (${criterionIds.join(", ")})`
  );
}

// UNVERIFIED(SPK-001): campaign.app_campaign_setting.app_id is the app id of an App campaign (spec 7.5b)
const CAMPAIGN_FIELDS = [
  "campaign.id",
  "campaign.name",
  "campaign.status",
  "campaign.advertising_channel_type",
  "campaign.app_campaign_setting.app_id",
  "campaign.app_campaign_setting.app_store",
];

export function campaignStructureQuery(): string {
  return `SELECT ${CAMPAIGN_FIELDS.join(", ")} FROM campaign`;
}

const AD_FIELDS = [
  "campaign.id",
  "ad_group.id",
  "ad_group_ad.ad.id",
  "ad_group_ad.ad.name",
  "ad_group_ad.ad.type",
  "ad_group_ad.status",
];

export function adStructureQuery(): string {
  return `SELECT ${AD_FIELDS.join(", ")} FROM ad_group_ad`;
}

// UNVERIFIED(SPK-001): ad_group_ad_asset_view links an ad to its video and image assets, with the thumbnail source
const AD_ASSET_FIELDS = [
  "campaign.id",
  "ad_group.id",
  "ad_group_ad.ad.id",
  "ad_group_ad_asset_view.field_type",
  "asset.id",
  "asset.name",
  "asset.type",
  "asset.youtube_video_asset.youtube_video_id",
  "asset.image_asset.full_size.url",
];

export function adAssetStructureQuery(): string {
  return (
    `SELECT ${AD_ASSET_FIELDS.join(", ")} FROM ad_group_ad_asset_view ` +
    "WHERE asset.type IN ('YOUTUBE_VIDEO', 'IMAGE', 'MEDIA_BUNDLE')"
  );
}
