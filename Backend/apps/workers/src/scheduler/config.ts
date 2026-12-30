import { loadEnv } from "@adintel/shared";
import { z } from "zod";

import { dailyOperationsSchema } from "../runtime/daily-operations";
import { STABILIZATION_MAX_AGE_DAYS } from "../runtime/lookback";
import { DEFAULT_DELIVERY_TODAY_EVERY_MS } from "../runtime/queue-registry";

// The Gap detector watches every day the Hot and Stabilization tiers own, T-0..T-14 (FR-ING-07), so backfill starts on
// the day before that window and never pulls a day a tier already pulls. SCHEDULER_BACKFILL_DAYS defaults to the window
// itself, which leaves no day to backfill: a new Ad Account starts with its last 14 days. A higher value turns it on.
export const GAP_WINDOW_DAYS = STABILIZATION_MAX_AGE_DAYS;

const DEFAULT_HOURLY_RETENTION_DAYS = 30;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const days = (fallback: number, max: number) =>
  z.preprocess(blankAsUnset, z.coerce.number().int().min(1).max(max).default(fallback));

const schedulerEnvSchema = z.object({
  SCHEDULER_GAP_GRACE_MINUTES: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).max(720).default(30)),
  SCHEDULER_BACKFILL_DAYS: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().min(GAP_WINDOW_DAYS).max(365).default(GAP_WINDOW_DAYS),
  ),
  SCHEDULER_BACKFILL_DAYS_PER_SCAN: days(10, 90),
  SCHEDULER_DISCOVERY_LOOKBACK_DAYS: days(7, 90),
  // UNVERIFIED(SPK-003): how many days Meta keeps the hourly breakdown is unknown, the whole backfill window is assumed
  SCHEDULER_HOURLY_RETENTION_DAYS_META: days(90, 365),
  // UNVERIFIED(SPK-001): how many days Google Ads serves segments.hour at ad level is unknown, 90 is assumed
  SCHEDULER_HOURLY_RETENTION_DAYS_GOOGLE: days(90, 365),
  // UNVERIFIED(SPK-003): TikTok stat_time_hour retention is unknown, 30 days is a conservative placeholder
  SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: days(30, 365),
  // The same setting the queue registry ticks delivery-today with; gap recovery and the delivery-today check read it to
  // know when the last tick was due.
  DELIVERY_TODAY_EVERY_MS: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().min(60_000).default(DEFAULT_DELIVERY_TODAY_EVERY_MS),
  ),
  GOOGLE_ADS_DAILY_OPERATIONS: dailyOperationsSchema,
});

export interface SchedulerConfig {
  gapGraceMinutes: number;
  backfillDays: number;
  backfillDaysPerScan: number;
  discoveryLookbackDays: number;
  defaultHourlyRetentionDays: number;
  hourlyRetentionByPlatform: Readonly<Record<string, number>>;
  deliveryTodayEveryMs: number;
  // The platforms whose daily quota is too small for the full cadence: their structure is refreshed every 4 hours and
  // their values are checked once an hour. Today's numbers keep their pace (ADR 0017, item 18).
  quotaLimitedPlatforms: ReadonlySet<string>;
}

export function loadSchedulerConfig(source: Record<string, string | undefined> = process.env): SchedulerConfig {
  const env = loadEnv(schedulerEnvSchema, source);
  return {
    gapGraceMinutes: env.SCHEDULER_GAP_GRACE_MINUTES,
    backfillDays: env.SCHEDULER_BACKFILL_DAYS,
    backfillDaysPerScan: env.SCHEDULER_BACKFILL_DAYS_PER_SCAN,
    discoveryLookbackDays: env.SCHEDULER_DISCOVERY_LOOKBACK_DAYS,
    defaultHourlyRetentionDays: DEFAULT_HOURLY_RETENTION_DAYS,
    hourlyRetentionByPlatform: {
      meta: env.SCHEDULER_HOURLY_RETENTION_DAYS_META,
      google: env.SCHEDULER_HOURLY_RETENTION_DAYS_GOOGLE,
      tiktok: env.SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK,
    },
    deliveryTodayEveryMs: env.DELIVERY_TODAY_EVERY_MS,
    quotaLimitedPlatforms: new Set(env.GOOGLE_ADS_DAILY_OPERATIONS === "unlimited" ? [] : ["google"]),
  };
}

export function hourlyRetentionDays(config: SchedulerConfig, platform: string): number {
  return Object.hasOwn(config.hourlyRetentionByPlatform, platform)
    ? (config.hourlyRetentionByPlatform[platform] ?? config.defaultHourlyRetentionDays)
    : config.defaultHourlyRetentionDays;
}
