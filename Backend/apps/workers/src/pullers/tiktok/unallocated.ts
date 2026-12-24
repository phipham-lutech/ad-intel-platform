import { TiktokPlatformError } from "@adintel/platform-clients";

import { dimensionOf, metricOf, statLabelOf, type ReportRow } from "./report";

// data-core knows the same prefix (writer/unallocated.rs): it sets a stored row of such an ad to zero once the payload
// that covers its hour no longer carries it.
const UNALLOCATED_AD_PREFIX = "unallocated:";

const DECIMAL = /^(-?)(\d+)(?:\.(\d{1,10}))?$/;
const SCALE = 10;

const REQUIRED_METRICS = ["spend", "impressions", "clicks"] as const;
const OPTIONAL_METRICS = ["video_play_actions", "video_watched_2s"] as const;
type AdditiveMetric = (typeof REQUIRED_METRICS)[number] | (typeof OPTIONAL_METRICS)[number];

// Metric values are decimal text, so they are subtracted as scaled integers and never as floating point.
function scaledOf(row: ReportRow, metric: AdditiveMetric): bigint | null {
  const text = metricOf(row, metric);
  if (text === "") {
    return null;
  }
  const match = DECIMAL.exec(text);
  if (!match) {
    throw new TiktokPlatformError("TIKTOK_UNAVAILABLE", { note: `${metric} của dòng báo cáo không đọc được` });
  }
  const [, sign = "", whole = "0", fraction = ""] = match;
  const value = BigInt(whole + fraction.padEnd(SCALE, "0"));
  return sign === "-" ? -value : value;
}

function textOf(value: bigint): string {
  const digits = value.toString().padStart(SCALE + 1, "0");
  const fraction = digits.slice(-SCALE).replace(/0+$/, "");
  return digits.slice(0, -SCALE) + (fraction === "" ? "" : `.${fraction}`);
}

function groupBy(rows: readonly ReportRow[], keyOf: (row: ReportRow) => string): Map<string, ReportRow[]> {
  const groups = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) {
      group.push(row);
    } else {
      groups.set(key, [row]);
    }
  }
  return groups;
}

// What the campaign row holds beyond the ads. A negative rest means TikTok revised the hour between the two
// reads: the ads then stand as they are.
function restOf(campaign: ReportRow, ads: readonly ReportRow[], metric: AdditiveMetric): bigint | null {
  const total = scaledOf(campaign, metric);
  if (total === null) {
    return null;
  }
  const rest = ads.reduce((left, ad) => left - (scaledOf(ad, metric) ?? 0n), total);
  return rest > 0n ? rest : 0n;
}

function restRow(campaign: ReportRow, ads: readonly ReportRow[]): { row: ReportRow; empty: boolean } {
  const campaignId = dimensionOf(campaign, "campaign_id");
  const metrics: Record<string, string> = { campaign_id: campaignId };
  let empty = true;
  for (const metric of [...REQUIRED_METRICS, ...OPTIONAL_METRICS]) {
    const rest = restOf(campaign, ads, metric);
    if (rest !== null) {
      metrics[metric] = textOf(rest);
      empty &&= rest === 0n;
    }
  }
  const currency = metricOf(campaign, "currency");
  if (currency !== "") {
    metrics.currency = currency;
  }
  const time = Object.entries(campaign.dimensions as Record<string, unknown>).filter(([key]) => key !== "campaign_id");
  const dimensions = { ad_id: `${UNALLOCATED_AD_PREFIX}${campaignId}`, ...Object.fromEntries(time) };
  return { row: { dimensions, metrics }, empty };
}

// For some Smart+ campaigns the ad level report leaves out part or all of the delivery the campaign level report has.
// The difference is kept on one row per campaign and time bucket, so the Spend of the campaign is right without
// guessing which ad spent it.
export function unallocatedRows(ads: readonly ReportRow[], campaigns: readonly ReportRow[]): ReportRow[] {
  const adsByCampaign = groupBy(ads, (row) => `${metricOf(row, "campaign_id")}|${statLabelOf(row)}`);
  const campaignsByLabel = groupBy(campaigns, (row) => `${dimensionOf(row, "campaign_id")}|${statLabelOf(row)}`);
  return [...campaignsByLabel].flatMap(([key, copies]) => {
    // The hour repeated when the clocks go back has two rows per id, in time order: the first copies belong together.
    const adCopies = [...groupBy(adsByCampaign.get(key) ?? [], (row) => dimensionOf(row, "ad_id")).values()];
    const rests = copies.map((campaign, index) =>
      restRow(
        campaign,
        adCopies.flatMap((rows) => rows.slice(index, index + 1)),
      ),
    );
    // Both copies travel or none: data-core would place a lone second copy on the first hour.
    return rests.every((rest) => rest.empty) ? [] : rests.map((rest) => rest.row);
  });
}

// At times TikTok answers some ad rows with "0" for both the campaign id and the currency, while the campaign level
// report still holds their delivery. "0" is no Campaign: such a row is left out of the payload, so what it spent stays
// on the unallocated row of the real Campaign until TikTok names it again.
export function namesCampaign(ad: ReportRow): boolean {
  const campaignId = metricOf(ad, "campaign_id");
  return campaignId !== "" && campaignId !== "0";
}

function spendByLabel(rows: readonly ReportRow[]): Map<string, bigint> {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    const label = statLabelOf(row);
    totals.set(label, (totals.get(label) ?? 0n) + (scaledOf(row, "spend") ?? 0n));
  }
  return totals;
}

// Leaving ad rows out is only safe while the unallocated rows hold their Spend. If they do not, the campaign report is
// incomplete too, and the pull fails so that it is tried again instead of storing too little.
export function assertSpendKept(leftOut: readonly ReportRow[], unallocated: readonly ReportRow[]): void {
  const kept = spendByLabel(unallocated);
  for (const [label, spend] of spendByLabel(leftOut)) {
    if (spend > (kept.get(label) ?? 0n)) {
      throw new TiktokPlatformError("TIKTOK_UNAVAILABLE", {
        note: `báo cáo cấp Campaign lúc ${label} thiếu Spend của các Ad không có Campaign`,
      });
    }
  }
}
