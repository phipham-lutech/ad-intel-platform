export type TiktokKind = "delivery" | "structure";
export type PullTier = "hot" | "stabilize" | "backfill" | "structure";
export type Granularity = "hourly" | "daily";

export interface PullPlan {
  tier: PullTier;
  kind: TiktokKind;
}

// UNVERIFIED(SPK-003): how many days back the TikTok report still returns stat_time_hour rows
export const HOURLY_RETENTION_DAYS = 30;

// One job pulls one Reporting Date. The scheduler (spec 7.6) puts T-0..T-7 on delivery-hot, T-8..T-30 on
// delivery-stabilize and the older days of the 60 day backfill on backfill; the queue is what tells this adapter the
// tier.
const PLAN_BY_QUEUE: Readonly<Record<string, PullPlan>> = {
  "delivery-today": { tier: "hot", kind: "delivery" },
  "delivery-hot": { tier: "hot", kind: "delivery" },
  "delivery-stabilize": { tier: "stabilize", kind: "delivery" },
  backfill: { tier: "backfill", kind: "delivery" },
  "structure-sync": { tier: "structure", kind: "structure" },
};

export function planOf(queueName: string, kind: string): PullPlan | null {
  const plan = Object.hasOwn(PLAN_BY_QUEUE, queueName) ? PLAN_BY_QUEUE[queueName] : undefined;
  return plan?.kind === kind ? plan : null;
}

// Only backfill reaches past the hourly retention, and only it may settle for one row per day (spec 7.5b).
export function granularityOf(tier: PullTier, ageDays: number): Granularity {
  return tier === "backfill" && ageDays > HOURLY_RETENTION_DAYS ? "daily" : "hourly";
}
