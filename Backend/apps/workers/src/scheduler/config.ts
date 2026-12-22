import { loadEnv } from "@adintel/shared";
import { z } from "zod";

import { STABILIZATION_MAX_AGE_DAYS } from "../runtime/lookback";

// The Gap detector watches every day the Hot and Stabilization tiers own, T-0..T-30 (FR-ING-07), so backfill starts on
// the day before that window and never pulls a day a tier already pulls.
export const GAP_WINDOW_DAYS = STABILIZATION_MAX_AGE_DAYS;

const DEFAULT_HOURLY_RETENTION_DAYS = 30;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const days = (fallback: number, max: number) =>
  z.preprocess(blankAsUnset, z.coerce.number().int().min(1).max(max).default(fallback));

const schedulerEnvSchema = z.object({
  SCHEDULER_GAP_GRACE_MINUTES: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).max(720).default(30)),
  SCHEDULER_BACKFILL_DAYS: z.preprocess(
    blankAsUnset,
    z.coerce
      .number()
      .int()
      .min(GAP_WINDOW_DAYS + 1)
      .max(365)
      .default(60),
  ),
  SCHEDULER_BACKFILL_DAYS_PER_SCAN: days(10, 90),
  SCHEDULER_DISCOVERY_LOOKBACK_DAYS: days(7, 90),
  // An account with no Spend for this many days stops being pulled every 15 minutes and is looked at every 6 hours;
  // 0 turns the slow lane off.
  SCHEDULER_IDLE_AFTER_DAYS: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).max(90).default(14)),
  // UNVERIFIED(SPK-003): how many days Meta keeps the hourly breakdown is unknown, the whole backfill window is assumed
  SCHEDULER_HOURLY_RETENTION_DAYS_META: days(90, 365),
  // UNVERIFIED(SPK-001): how many days Google Ads serves segments.hour at ad level is unknown, 90 is assumed
  SCHEDULER_HOURLY_RETENTION_DAYS_GOOGLE: days(90, 365),
  // UNVERIFIED(SPK-003): TikTok stat_time_hour retention is unknown, 30 days is a conservative placeholder
  SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: days(30, 365),
});

export interface SchedulerConfig {
  gapGraceMinutes: number;
  backfillDays: number;
  backfillDaysPerScan: number;
  discoveryLookbackDays: number;
  idleAfterDays: number;
  defaultHourlyRetentionDays: number;
  hourlyRetentionByPlatform: Readonly<Record<string, number>>;
}

export function loadSchedulerConfig(source: Record<string, string | undefined> = process.env): SchedulerConfig {
  const env = loadEnv(schedulerEnvSchema, source);
  return {
    gapGraceMinutes: env.SCHEDULER_GAP_GRACE_MINUTES,
    backfillDays: env.SCHEDULER_BACKFILL_DAYS,
    backfillDaysPerScan: env.SCHEDULER_BACKFILL_DAYS_PER_SCAN,
    discoveryLookbackDays: env.SCHEDULER_DISCOVERY_LOOKBACK_DAYS,
    idleAfterDays: env.SCHEDULER_IDLE_AFTER_DAYS,
    defaultHourlyRetentionDays: DEFAULT_HOURLY_RETENTION_DAYS,
    hourlyRetentionByPlatform: {
      meta: env.SCHEDULER_HOURLY_RETENTION_DAYS_META,
      google: env.SCHEDULER_HOURLY_RETENTION_DAYS_GOOGLE,
      tiktok: env.SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK,
    },
  };
}

export function hourlyRetentionDays(config: SchedulerConfig, platform: string): number {
  return Object.hasOwn(config.hourlyRetentionByPlatform, platform)
    ? (config.hourlyRetentionByPlatform[platform] ?? config.defaultHourlyRetentionDays)
    : config.defaultHourlyRetentionDays;
}
