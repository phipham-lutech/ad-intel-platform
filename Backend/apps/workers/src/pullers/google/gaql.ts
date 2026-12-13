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
  const from = assertCalendarDate(window.from);
  const to = assertCalendarDate(window.to);
  return `SELECT ${deliverySelect(true)} FROM ad_group_ad WHERE segments.date BETWEEN '${from}' AND '${to}'`;
}

export function dailyDeliveryQuery(date: string): string {
  return `SELECT ${deliverySelect(false)} FROM ad_group_ad WHERE segments.date = '${assertCalendarDate(date)}'`;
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
