// Every number the puller asks Meta for is a count or an amount. Rates (CTR, CPC, CPM, frequency, ROAS, cost per
// action) are derived by data-core from the atomic numbers (ADR 0001, spec 7.2), so a field that Meta computes itself
// is never requested.
const RATIO_FIELD = /(^|_)(ctr|cpc|cpm|cpp|cpa|roas|frequency|rate|ranking)(_|$)|^cost_per_|_cost_per_|percent/;

export function isRatioField(field: string): boolean {
  return RATIO_FIELD.test(field);
}

export const DELIVERY_FIELDS: readonly string[] = [
  "account_id",
  "account_currency",
  "campaign_id",
  "ad_id",
  "date_start",
  "date_stop",
  "spend",
  "impressions",
  "clicks",
  "inline_link_clicks",
  // 3-second video plays (Hook Views) are the video_view action of `actions`: Graph v26 answers 400 to the
  // video_3_sec_watched_actions field.
  "actions",
  "video_play_actions",
];

// Reach is unique people, so it exists per day and ad only; asking for it together with the hour breakdown is an error.
// UNVERIFIED(SPK-003): reach next to the daily pull of old backfill days is not yet checked against a real response
export const DAILY_ONLY_INSIGHT_FIELDS: readonly string[] = ["reach"];

export const ATOMIC_INSIGHT_FIELDS: ReadonlySet<string> = new Set([...DELIVERY_FIELDS, ...DAILY_ONLY_INSIGHT_FIELDS]);

export const HOURLY_BREAKDOWN = "hourly_stats_aggregated_by_advertiser_time_zone";

// Meta refuses the country breakdown next to the hour breakdown, so the country pull is daily.
// UNVERIFIED(SPK-003): the `country` value Meta gives a row whose country it does not know
export const COUNTRY_BREAKDOWN = "country";

// Install split: click-through installs are the 7 day click window, view-through installs the 1 day view window.
// UNVERIFIED(SPK-003): the attribution windows that give click-through and view-through installs
export const ATTRIBUTION_WINDOWS: readonly string[] = ["7d_click", "1d_view"];

export const CAMPAIGN_FIELDS: readonly string[] = [
  "id",
  "name",
  "status",
  "effective_status",
  "objective",
  "promoted_object",
  "updated_time",
];

// The app a Campaign promotes is on its ad sets, so the structure pull reads them next to the Campaigns. A v26 response
// (2026-12-14) confirms it: OUTCOME_APP_PROMOTION Campaigns carry no promoted_object, their ad sets do.
export const AD_SET_FIELDS: readonly string[] = [
  "id",
  "campaign_id",
  "name",
  "effective_status",
  "promoted_object{application_id,object_store_url,custom_event_type}",
];

// The media of an ad is video_id or image_hash on its creative, with the thumbnail Meta renders for it. Meta renders
// thumbnail_url at 64 px unless thumbnail_width and thumbnail_height are set on the creative; a v26 response
// (2026-12-14) confirms the field expansion modifiers below return a 480 px rendering.
// UNVERIFIED(SPK-003): video_id and image_hash on AdCreative, dynamic creative ads carry neither
// UNVERIFIED(SPK-003): how long the thumbnail URL stays valid for pHash
// The video file itself is not readable with the ads token (v26 leaves `source` out of a video), so the Creative
// preview is the ad's preview_shareable_link, a page on Meta.
export const AD_FIELDS: readonly string[] = [
  "id",
  "campaign_id",
  "adset_id",
  "name",
  "status",
  "effective_status",
  "updated_time",
  "preview_shareable_link",
  "creative.thumbnail_width(480).thumbnail_height(480){id,video_id,image_hash,thumbnail_url}",
];
