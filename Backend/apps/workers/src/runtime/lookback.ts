// Lookback Tiers by the age of a Reporting Date in days (spec 7.6): Hot is T-0..T-7 and runs every 15 minutes so the
// first week stays as fresh as possible, Stabilization is T-8..T-14 every 4 hours. Together they are all the project
// pulls (ADR 0017, item 14): an older day belongs to backfill, which is off unless SCHEDULER_BACKFILL_DAYS is raised.
export const HOT_MAX_AGE_DAYS = 7;
export const STABILIZATION_MAX_AGE_DAYS = 14;

export type LookbackTier = "hot" | "stabilization" | "backfill";

export function lookbackTierOfAge(ageDays: number): LookbackTier {
  if (ageDays <= HOT_MAX_AGE_DAYS) {
    return "hot";
  }
  return ageDays <= STABILIZATION_MAX_AGE_DAYS ? "stabilization" : "backfill";
}
