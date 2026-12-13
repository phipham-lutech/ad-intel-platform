import { z } from "zod";

import { dayDiff, localDateRange, reportingDateOf, startedReportingHours, type DateRange } from "./reporting-time";
import { pullJobDataSchema } from "../../runtime/pull-processor";

export const TIER_NAMES = ["hot", "stabilization", "backfill"] as const;
export type TierName = (typeof TIER_NAMES)[number];

export const META_PULL_KINDS = ["delivery", "structure"] as const;
export type MetaPullKind = (typeof META_PULL_KINDS)[number];

export const metaJobDataSchema = pullJobDataSchema.safeExtend({
  platform: z.literal("meta"),
  kind: z.enum(META_PULL_KINDS),
  tier: z.enum(TIER_NAMES).optional(),
  granularity: z.enum(["hourly", "daily"]).optional(),
});

export type MetaJobData = z.output<typeof metaJobDataSchema>;

export interface TierParams {
  pageLimit: number;
  maxPages: number;
}

// Hot reads the last three Reporting Dates every 15 minutes, so it stays small and fails fast. Backfill reads one old
// day at a time on the low priority queue and may take bigger and more pages.
// UNVERIFIED(SPK-003): page size and page cap per tier are placeholders until a ~4,500 Campaign account is measured
export const TIER_PARAMS: Readonly<Record<TierName, TierParams>> = {
  hot: { pageLimit: 500, maxPages: 200 },
  stabilization: { pageLimit: 500, maxPages: 400 },
  backfill: { pageLimit: 1_000, maxPages: 800 },
};

export const STRUCTURE_PARAMS: TierParams = { pageLimit: 200, maxPages: 500 };

const HOT_MAX_AGE_DAYS = 2;
const STABILIZATION_MAX_AGE_DAYS = 7;

// UNVERIFIED(SPK-003): how far back Meta keeps the hourly breakdown is unknown, 90 days is the backfill window
export const META_HOURLY_RETENTION_DAYS = 90;

export function resolveTier(requested: TierName | undefined, date: string, now: Date): TierName {
  if (requested) {
    return requested;
  }
  const age = dayDiff(reportingDateOf(now), date);
  if (age <= HOT_MAX_AGE_DAYS) {
    return "hot";
  }
  return age <= STABILIZATION_MAX_AGE_DAYS ? "stabilization" : "backfill";
}

export interface DeliveryPlanInput {
  date: string;
  timezone: string;
  granularity?: "hourly" | "daily" | undefined;
  now: Date;
}

export interface DeliveryPlan {
  hourly: boolean;
  range: DateRange;
  hours: number[];
}

// Hourly: the account-local dates that cover the 24 hours of the Reporting Date, and the hours that have begun.
// Daily (older than the platform keeps hourly rows, or forced by the scheduler): the calendar date of the Ad Account
// itself, which data-core lands on reporting_hour 0 with hourly_unavailable.
export function planDelivery(input: DeliveryPlanInput): DeliveryPlan | null {
  if (startedReportingHours(input.date, input.now).length === 0) {
    return null;
  }
  const age = dayDiff(reportingDateOf(input.now), input.date);
  const hourly = input.granularity === undefined ? age <= META_HOURLY_RETENTION_DAYS : input.granularity === "hourly";
  if (!hourly) {
    return { hourly: false, range: { since: input.date, until: input.date }, hours: [] };
  }
  return {
    hourly: true,
    range: localDateRange(input.timezone, input.date),
    hours: startedReportingHours(input.date, input.now),
  };
}
