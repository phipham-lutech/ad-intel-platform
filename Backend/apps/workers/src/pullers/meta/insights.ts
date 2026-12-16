import { paginate, type GraphGetter, type MetaCredential } from "@adintel/platform-clients";
import { z } from "zod";

import {
  ATTRIBUTION_WINDOWS,
  COUNTRY_BREAKDOWN,
  DAILY_ONLY_INSIGHT_FIELDS,
  DELIVERY_FIELDS,
  HOURLY_BREAKDOWN,
} from "./fields";
import { accountPath } from "./graph-path";

import type { DeliveryPlan, TierParams } from "./job-data";

export type InsightRow = Record<string, unknown>;

export interface DeliveryPayload {
  data: InsightRow[];
  paging: Record<string, never>;
}

export interface DeliveryFetchInput {
  accountId: string;
  plan: DeliveryPlan;
  params: TierParams;
  credential: MetaCredential;
}

export interface DeliveryFetchResult {
  rowCount: number;
  payload: DeliveryPayload;
}

const rowSchema = z.record(z.string(), z.unknown());

function text(row: InsightRow, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

// Meta does not promise the page order between two calls. Sorting by day, hour and ad makes the bytes, and so the
// SHA-256 that FR-ING-04 dedupes on, depend on the data only.
function compareRows(left: InsightRow, right: InsightRow): number {
  const keys = ["date_start", HOURLY_BREAKDOWN, COUNTRY_BREAKDOWN, "ad_id"];
  for (const key of keys) {
    const a = text(left, key);
    const b = text(right, key);
    if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

// UNVERIFIED(SPK-003): whether level=ad returns spend of ads deleted or archived after they delivered without an
// ad.effective_status filter; if not, Cost Export undercounts and the filter must list ARCHIVED and DELETED
function requestParams(plan: DeliveryPlan): Record<string, string> {
  const common: Record<string, string> = {
    level: "ad",
    time_increment: "1",
    time_range: JSON.stringify(plan.range),
    action_attribution_windows: JSON.stringify(ATTRIBUTION_WINDOWS),
  };
  return plan.hourly ? { ...common, breakdowns: HOURLY_BREAKDOWN } : common;
}

// One payload for the whole pull: the pages of the insights edge, in the envelope data-core reads. A cut list is worse
// than none (hours would be marked complete with ads missing), so a pull that reaches the page cap fails.
// UNVERIFIED(SPK-003): a synchronous insights read may time out at ~4,500 Campaigns, async report job is the fallback
export async function fetchDeliveryPayload(
  graph: GraphGetter,
  input: DeliveryFetchInput,
): Promise<DeliveryFetchResult> {
  const rows = await paginate(graph, {
    path: `${accountPath(input.accountId)}/insights`,
    fields: input.plan.hourly ? DELIVERY_FIELDS : [...DELIVERY_FIELDS, ...DAILY_ONLY_INSIGHT_FIELDS],
    item: rowSchema,
    credential: input.credential,
    maxPages: input.params.maxPages,
    limit: input.params.pageLimit,
    params: requestParams(input.plan),
    onTruncate: "throw",
  });
  const data = rows.toSorted(compareRows);
  return { rowCount: data.length, payload: { data, paging: {} } };
}

export interface CountryFetchInput {
  accountId: string;
  date: string;
  params: TierParams;
  credential: MetaCredential;
}

// One calendar day of the Ad Account by country. Reach is unique people per country and is not stored, so it is not
// asked for.
export async function fetchDeliveryCountryPayload(
  graph: GraphGetter,
  input: CountryFetchInput,
): Promise<DeliveryFetchResult> {
  const rows = await paginate(graph, {
    path: `${accountPath(input.accountId)}/insights`,
    fields: DELIVERY_FIELDS,
    item: rowSchema,
    credential: input.credential,
    maxPages: input.params.maxPages,
    limit: input.params.pageLimit,
    params: {
      level: "ad",
      time_increment: "1",
      time_range: JSON.stringify({ since: input.date, until: input.date }),
      action_attribution_windows: JSON.stringify(ATTRIBUTION_WINDOWS),
      breakdowns: COUNTRY_BREAKDOWN,
    },
    onTruncate: "throw",
  });
  const data = rows.toSorted(compareRows);
  return { rowCount: data.length, payload: { data, paging: {} } };
}
