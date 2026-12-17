import { mapDailyFigures, mapMeasure } from "./report.mapper";

import type { AnalyticsCreativeDetail, Plain } from "./analytics.types";
import type { CreativeDetail } from "../../openapi/contract/evaluation.dto";

export type CreativeAnalytics = Pick<
  Plain<CreativeDetail>,
  | "spend"
  | "ipm"
  | "hook_rate"
  | "hook_rate_by_platform"
  | "impressions"
  | "ctr"
  | "cpm"
  | "platform_installs"
  | "platform_cpi"
  | "campaign_count"
  | "first_delivery_date"
  | "last_delivery_date"
  | "last_synced_at"
  | "delivery"
  | "campaigns"
  | "ads"
>;

// Renames only: the figures are data-core's (ADR 0001). The Creative row figures are the range totals of `delivery`,
// except the Hook Rate, which the row has always carried in percent.
export function mapCreativeAnalytics(
  detail: AnalyticsCreativeDetail,
  appNames: ReadonlyMap<string, string>,
): CreativeAnalytics {
  const delivery = mapDailyFigures(detail.delivery);
  return {
    spend: delivery.spend,
    ipm: delivery.ipm,
    hook_rate: mapMeasure(detail.hook_rate_percent),
    hook_rate_by_platform: detail.hook_rate_by_platform.map((entry) => ({
      platform: entry.platform_code,
      hook_rate: mapMeasure(entry.hook_rate_percent),
    })),
    impressions: delivery.impressions,
    ctr: delivery.ctr,
    cpm: delivery.cpm,
    platform_installs: delivery.platform_installs,
    platform_cpi: delivery.platform_cpi,
    campaign_count: detail.campaigns.length,
    first_delivery_date: detail.first_delivery_date,
    last_delivery_date: detail.last_delivery_date,
    last_synced_at: detail.last_synced_at,
    delivery,
    campaigns: detail.campaigns.map((campaign) => ({
      id: campaign.campaign_id,
      name: campaign.name,
      platform: campaign.platform_code,
      app_id: campaign.app_id,
      app_name: appNames.get(campaign.app_id) ?? null,
      os: campaign.os,
      status: campaign.status,
      spend: campaign.spend_usd,
      impressions: { value: String(campaign.impressions), pending: false },
    })),
    ads: detail.ads.map((ad) => ({
      id: ad.ad_id,
      external_id: ad.external_id,
      name: ad.name,
      status: ad.status,
      campaign_id: ad.campaign_id,
      campaign_name: ad.campaign_name,
      spend: ad.spend_usd,
    })),
  };
}
