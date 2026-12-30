import type { TrackedAccount } from "./types";
import type { QueueName } from "../runtime/queue-registry";

export type SchedulerTier = "hot" | "stabilization" | "backfill";

export type PullGranularity = "hourly" | "daily";

export type PullKind = "delivery" | "delivery_country" | "structure";

// The platforms with a by-country delivery pull.
export const COUNTRY_PLATFORMS: ReadonlySet<string> = new Set(["meta", "google", "tiktok"]);

// The platforms whose by-country pull of today runs on delivery-today, next to today's totals. For the others it runs
// on delivery-hot (todayCountryJobs in tiers.ts), so today's totals never wait behind it.
export const COUNTRY_ON_TODAY_QUEUE: ReadonlySet<string> = new Set(["meta"]);

// The platforms that answer several days of day totals in one query at the price of one. Their older days go out as one
// job per Ad Account instead of one per day.
export const DATE_RANGE_PLATFORMS: ReadonlySet<string> = new Set(["google"]);

// The job data the scheduler hands to the pullers. platform, accountId, date and kind are the base of every pull job
// (runtime pull-processor); the rest is the contract between the scheduler and ING-003..005:
//  - tier: the Lookback Tier the job runs for.
//  - dateFrom: the job covers every day from this one to `date`, which is then the newest. Only for the platforms of
//    DATE_RANGE_PLATFORMS.
//  - granularity: "daily" asks for day totals that land on reporting_hour 0 with hourly_unavailable (spec 7.5b).
//  - hours: only these Reporting Hours of the date are missing; absent means the whole date. A puller reports every
//    requested hour in the hours of its ingest.raw message, also an hour the platform returned no row for, otherwise
//    that hour keeps no ok Watermark and the Gap scan asks for it again.
export interface ScheduledPullData {
  platform: string;
  accountId: string;
  date: string;
  dateFrom?: string;
  kind: PullKind;
  tier?: SchedulerTier;
  granularity?: PullGranularity;
  hours?: number[];
  // The payload is ingested even when it equals the last one.
  force?: boolean;
}

export interface PullJobSpec {
  queue: QueueName;
  data: ScheduledPullData;
  dedupeId: string;
  // BullMQ priority inside the queue: a lower number is taken first. Absent means no ordering beyond arrival.
  priority?: number;
}

export interface JobSink {
  enqueue(jobs: readonly PullJobSpec[]): Promise<void>;
}

export function dedupeIdOf(scope: string, data: ScheduledPullData): string {
  return [scope, data.platform, data.accountId, data.kind, data.date].join("|");
}

export function deliveryJob(
  queue: QueueName,
  tier: SchedulerTier,
  account: TrackedAccount,
  date: string,
  extra: { granularity?: PullGranularity; hours?: readonly number[]; scope?: string; dateFrom?: string } = {},
): PullJobSpec {
  const data: ScheduledPullData = {
    platform: account.platform,
    accountId: account.externalId,
    date,
    ...(extra.dateFrom === undefined ? {} : { dateFrom: extra.dateFrom }),
    kind: "delivery",
    tier,
    granularity: extra.granularity ?? "hourly",
    ...(extra.hours === undefined ? {} : { hours: [...extra.hours] }),
  };
  return { queue, data, dedupeId: dedupeIdOf(extra.scope ?? tier, data) };
}

// By country: the platform answers day totals only, so the job has no granularity nor hours.
export function deliveryCountryJob(
  queue: QueueName,
  tier: SchedulerTier,
  account: TrackedAccount,
  date: string,
  dateFrom?: string,
): PullJobSpec {
  const data: ScheduledPullData = {
    platform: account.platform,
    accountId: account.externalId,
    date,
    ...(dateFrom === undefined ? {} : { dateFrom }),
    kind: "delivery_country",
    tier,
  };
  return { queue, data, dedupeId: dedupeIdOf(tier, data) };
}

export function structureJob(account: TrackedAccount, date: string): PullJobSpec {
  const data: ScheduledPullData = {
    platform: account.platform,
    accountId: account.externalId,
    date,
    kind: "structure",
  };
  return { queue: "structure-sync", data, dedupeId: dedupeIdOf("structure", data) };
}
