import { adAssetStructureQuery, adStructureQuery, campaignStructureQuery } from "./gaql";
import { inFixedOrder, type KeyedRow } from "./ordering";

export interface StructureQueries {
  campaigns: string;
  ads: string;
  adAssets: string;
}

export function structureQueries(): StructureQueries {
  return { campaigns: campaignStructureQuery(), ads: adStructureQuery(), adAssets: adAssetStructureQuery() };
}

function idOf(row: unknown, path: readonly string[]): string {
  let cursor: unknown = row;
  for (const step of path) {
    if (typeof cursor !== "object" || cursor === null) {
      return "";
    }
    cursor = (cursor as Record<string, unknown>)[step];
  }
  return typeof cursor === "string" || typeof cursor === "number" ? String(cursor) : "";
}

function ordered(rows: readonly unknown[], paths: readonly (readonly string[])[]): unknown[] {
  const keyed: KeyedRow[] = rows.map((row) => ({
    row,
    sortKey: paths.map((path) => idOf(row, path)).join("|"),
  }));
  return inFixedOrder(keyed).map((entry) => entry.row);
}

export interface StructurePayloadInput {
  campaigns: readonly unknown[];
  ads: readonly unknown[];
  adAssets: readonly unknown[];
  reportingDate: string;
  maxPayloadBytes: number;
}

export interface StructurePayload {
  part?: string;
  payload: string;
}

interface StructureSets {
  campaigns: unknown[];
  ads: unknown[];
  ad_assets: unknown[];
}

function payloadOf(sets: StructureSets, reportingDate: string): string {
  return JSON.stringify({ ...sets, pull: { reporting_date: reportingDate } });
}

// One Raw Payload holds the three result sets of one sync, so data-core sees a consistent Campaign, Ad and Platform
// Media snapshot. Each set keeps the rows of googleAds:search as Google sent them, in one fixed order. A snapshot over
// the byte limit is split into one part per set; a set that is absent or empty in a part means nothing to upsert and
// never means that anything was deleted.
export function structurePayloads(input: StructurePayloadInput): StructurePayload[] {
  const sets: StructureSets = {
    campaigns: ordered(input.campaigns, [["campaign", "id"]]),
    ads: ordered(input.ads, [
      ["campaign", "id"],
      ["adGroupAd", "ad", "id"],
    ]),
    ad_assets: ordered(input.adAssets, [
      ["adGroupAd", "ad", "id"],
      ["adGroupAdAssetView", "fieldType"],
      ["asset", "id"],
    ]),
  };
  const whole = payloadOf(sets, input.reportingDate);
  if (Buffer.byteLength(whole) <= input.maxPayloadBytes) {
    return [{ payload: whole }];
  }
  return [
    {
      part: "campaigns",
      payload: payloadOf({ campaigns: sets.campaigns, ads: [], ad_assets: [] }, input.reportingDate),
    },
    { part: "ads", payload: payloadOf({ campaigns: [], ads: sets.ads, ad_assets: [] }, input.reportingDate) },
    {
      part: "ad_assets",
      payload: payloadOf({ campaigns: [], ads: [], ad_assets: sets.ad_assets }, input.reportingDate),
    },
  ];
}
