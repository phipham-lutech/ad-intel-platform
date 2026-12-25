export type TiktokKind = "delivery" | "delivery_country" | "structure";
export type PullTier = "hot" | "stabilize" | "backfill" | "structure";
export type Granularity = "hourly" | "daily";

export interface PullPlan {
  tier: PullTier;
  kind: TiktokKind;
}

// UNVERIFIED(SPK-003): how many days back the TikTok report still returns stat_time_hour rows
export const HOURLY_RETENTION_DAYS = 30;

// One job pulls one Reporting Date. The scheduler (spec 7.6) puts T-0..T-7 on delivery-hot, T-8..T-14 on
// delivery-stabilize and any older day on backfill; the queue is what tells this adapter the
// tier.
const TIER_BY_QUEUE: Readonly<Record<string, PullTier>> = {
  "delivery-today": "hot",
  "delivery-hot": "hot",
  "delivery-stabilize": "stabilize",
  backfill: "backfill",
  "structure-sync": "structure",
};

function runsOn(kind: string, queueName: string, tier: PullTier): kind is TiktokKind {
  if (tier === "structure") {
    return kind === "structure";
  }
  // By country never runs on the queue of today's totals, so it cannot hold them back.
  return kind === "delivery" || (kind === "delivery_country" && queueName !== "delivery-today");
}

export function planOf(queueName: string, kind: string): PullPlan | null {
  const tier = Object.hasOwn(TIER_BY_QUEUE, queueName) ? TIER_BY_QUEUE[queueName] : undefined;
  return tier !== undefined && runsOn(kind, queueName, tier) ? { tier, kind } : null;
}

// Only backfill reaches past the hourly retention, and only it may settle for one row per day (spec 7.5b).
export function granularityOf(tier: PullTier, ageDays: number): Granularity {
  return tier === "backfill" && ageDays > HOURLY_RETENTION_DAYS ? "daily" : "hourly";
}
