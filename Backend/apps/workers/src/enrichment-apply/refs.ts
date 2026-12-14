import type { EnrichmentCreative } from "../pullers/ads-management/client";

export type PlatformRef = EnrichmentCreative["platform_refs"][number];
export type AdRef = EnrichmentCreative["ad_refs"][number];

// Ads Management platform codes (contract enrichment-creatives.v1) to ad_platforms.code.
export const PLATFORM_CODES = { META: "meta", GOOGLE_ADS: "google", TIKTOK: "tiktok" } as const;

export function refKey(platform: string, accountExternalId: string, externalId: string): string {
  return [platform, accountExternalId, externalId].join("\u0000");
}

export function platformRefKey(ref: PlatformRef): string {
  return refKey(PLATFORM_CODES[ref.platform], ref.ad_account_external_id, ref.external_ref);
}

export function adRefKey(ref: AdRef): string {
  return refKey(PLATFORM_CODES[ref.platform], ref.ad_account_external_id, ref.external_ad_id);
}
