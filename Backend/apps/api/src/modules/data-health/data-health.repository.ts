import type { HourSyncItem, ReconcileScope } from "./data-health.schemas";

export const DATA_HEALTH_REPOSITORY = Symbol("DATA_HEALTH_REPOSITORY");

export type GapStatus = "pending" | "gap_retrying";
// Why no pull runs for an Ad Account: only an active credential gets one.
export type PullBlock = "credential_error" | "credential_disabled" | "credential_missing";
export type HoldStatus = "open" | "released";
export type AlertKind =
  | "gap"
  | "anomaly"
  | "orphan_campaign"
  | "untracked_account"
  | "unmapped_campaign"
  | "enrichment_down"
  | "fx_provisional"
  | "app_mapping_conflict"
  | "credential_error"
  | "ai_key_error";
export type AlertStatus = "open" | "resolved";
export type AlertCounts = Record<AlertKind, number>;

export const ALERT_KINDS: readonly AlertKind[] = [
  "gap",
  "anomaly",
  "orphan_campaign",
  "untracked_account",
  "unmapped_campaign",
  "enrichment_down",
  "fx_provisional",
  "app_mapping_conflict",
  "credential_error",
  "ai_key_error",
];

export interface GapRecord {
  readonly platform: string;
  readonly adAccountId: string;
  readonly adAccountName: string;
  readonly reportingDate: string;
  readonly reportingHour: number;
  readonly kind: string;
  readonly status: GapStatus;
  readonly lastSyncedAt: Date | null;
}

export interface HoldRecord {
  readonly id: string;
  readonly platform: string;
  readonly adAccountId: string;
  readonly reportingDate: string;
  readonly reportingHour: number;
  readonly kind: string;
  readonly rule: string;
  readonly observed: string;
  readonly baseline: string;
  readonly status: HoldStatus;
  readonly resolvedBy: string | null;
  readonly createdAt: Date;
}

// One Ad Account the Data Health page tracks, with the newest hour that was written successfully and the newest sync.
// Both are null until the Account has a successful delivery pull.
export interface FreshnessRecord {
  readonly platform: string;
  readonly adAccountId: string;
  readonly adAccountName: string;
  readonly latestOkDate: string | null;
  readonly latestOkHour: number | null;
  readonly lastSyncedAt: Date | null;
  // Set only while the delivery pulls wait for the rate limit of the platform.
  readonly rateLimitedUntil: Date | null;
  readonly pullBlockedBy: PullBlock | null;
}

export interface AlertRecord {
  readonly id: string;
  readonly kind: AlertKind;
  readonly ref: Record<string, unknown>;
  readonly status: AlertStatus;
  readonly createdAt: Date;
}

export interface GapFilter {
  readonly platform: string | undefined;
  readonly adAccountId: string | undefined;
  readonly offset: number;
  readonly limit: number;
}

export interface HoldFilter extends GapFilter {
  readonly status: HoldStatus;
}

export interface FreshnessFilter {
  readonly platform: string | undefined;
  readonly offset: number;
  readonly limit: number;
}

export interface AlertFilter {
  readonly kind: AlertKind | undefined;
  readonly status: AlertStatus;
  readonly offset: number;
  readonly limit: number;
}

// One transaction around a hold. The service decides, the transaction reads and writes, and an event published before
// it returns is rolled back with the rows if the publish fails.
export interface HoldTransaction {
  lockHold(id: string): Promise<HoldRecord | null>;
  markReleased(id: string, userId: string): Promise<HoldRecord>;
  resolveAnomalyAlerts(holdId: string): Promise<void>;
}

export interface DataHealthRepository {
  listGaps(filter: GapFilter): Promise<GapRecord[]>;
  listFreshness(filter: FreshnessFilter): Promise<FreshnessRecord[]>;
  listHolds(filter: HoldFilter): Promise<HoldRecord[]>;
  listAlerts(filter: AlertFilter): Promise<AlertRecord[]>;
  // Open counts per kind, from the same sources the lists read: gap = missing hours on tracked Ad Accounts, anomaly =
  // open holds, every other kind = open alerts. A kind with nothing open may be left out.
  countOpen(platform: string | undefined): Promise<Partial<AlertCounts>>;
  transaction<T>(work: (tx: HoldTransaction) => Promise<T>): Promise<T>;
  // Queues one reconciliation request for the worker. Returns false when a request is already queued or running.
  queueReconcile(requestedBy: string, adAccountId: string | null, scope: ReconcileScope): Promise<boolean>;
  // Queues the picked hours for the scheduler, all or none. Returns false when an Ad Account does not exist.
  queueHourSync(requestedBy: string, items: readonly HourSyncItem[]): Promise<boolean>;
  reconciliationSummary(): Promise<ReconciliationSummaryRecord>;
}

// lastRunAt counts clean runs only. lastError is the error of the newest failed run while no clean run came after it.
export interface ReconciliationSummaryRecord {
  readonly lastRunAt: string | null;
  readonly lastFailedAt: string | null;
  readonly lastError: string | null;
  readonly suspectHours: number;
}
