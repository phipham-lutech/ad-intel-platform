import type { AdAccountStatus } from "@adintel/platform-clients";

export type WatermarkStatus = "pending" | "ok" | "gap_retrying" | "anomaly_hold";

export type CredentialStatus = "active" | "error" | "disabled";

// What a Data Health request pulls: the whole window with the two newest days first, or today only.
export type ReconcileRequestScope = "window" | "today";

export interface ReconcileRequest {
  id: string;
  adAccountId: string | null;
  scope: ReconcileRequestScope;
}

// Hours of one day of one Ad Account that someone picked on the Data Health heatmap.
export interface HourSyncRequest {
  id: string;
  adAccountId: string;
  reportingDate: string;
  hours: number[];
}

export interface TrackedAccount {
  id: string;
  platform: string;
  externalId: string;
  credentialId: string;
}

export interface AccountState {
  tracked: boolean;
  credentialStatus: CredentialStatus | null;
}

export interface DeliveryWatermark {
  adAccountId: string;
  reportingDate: string;
  reportingHour: number;
  status: WatermarkStatus;
  hourlyUnavailable: boolean;
  // When the platform was last read for this hour, whether or not the payload had changed; null when never.
  syncedAtMs?: number | null;
}

export interface SuspectHour {
  account: TrackedAccount;
  reportingDate: string;
  reportingHour: number;
}

// One reconciliation run, written once it ends. `compared` counts the hours re-pulled, `changed` the hours whose stored
// value moved, `skipped` the accounts left alone because their source failed or returned nothing. A pass that threw is
// written with status 'failed' and a short error.
export interface ReconciliationRun {
  windowFrom: string;
  windowTo: string;
  compared: number;
  changed: number;
  skipped: number;
  maxDelta: string;
  status: "ok" | "failed";
  error: string | null;
}

export interface GapHour {
  account: TrackedAccount;
  reportingDate: string;
  reportingHour: number;
}

export interface SeedRow {
  reportingDate: string;
  reportingHour: number;
  hourlyUnavailable: boolean;
}

// delivery_country came after delivery, so an Ad Account whose delivery backfill is done still gets one by country.
export type BackfillKind = "delivery" | "delivery_country";

export interface BackfillPlan {
  kind: BackfillKind;
  account: TrackedAccount;
  windowFrom: string;
  windowTo: string;
  seeds: readonly SeedRow[];
}

export interface BackfillDay {
  kind: BackfillKind;
  account: TrackedAccount;
  reportingDate: string;
  hours: number[];
  hourlyUnavailable: boolean;
}

export interface DiscoveryCredential {
  id: string;
  platform: string;
  kind: string;
  secretEnc: string;
  meta: Record<string, unknown>;
}

export interface DiscoveredAccount {
  externalId: string;
  name: string;
  currency: string;
  timezone: string;
  recentSpend: string | null;
  // Absent when the platform sent no status or one we do not know.
  status?: AdAccountStatus;
  statusReason?: string;
}

export interface AccountListing {
  accounts: readonly DiscoveredAccount[];
  // Every account the platform named, those whose details cannot be stored included.
  listedIds: readonly string[];
  // False when the list may be wider than the credential: it then only updates the status of accounts already stored.
  exact: boolean;
}

// External ids of tracked accounts whose pulls stop or start again with this check.
export interface AccountStatusChanges {
  stopped: string[];
  resumed: string[];
}

export interface SavedAccount {
  id: string;
  isTracked: boolean;
}

export interface SchedulerStore {
  // Every Ad Account the scheduler pulls: tracked, on an active credential and not reported inactive by the platform.
  trackedAccounts(): Promise<TrackedAccount[]>;
  trackedAccount(adAccountId: string): Promise<TrackedAccount | null>;
  // The Ad Accounts whose campaign and ad list was already read on `date`.
  structureSyncedAccounts(date: string): Promise<ReadonlySet<string>>;
  accountState(platform: string, externalId: string): Promise<AccountState | null>;
  deliveryWatermarks(from: string, to: string): Promise<DeliveryWatermark[]>;
  markGapHours(gaps: readonly GapHour[]): Promise<void>;
  // A day a platform answers as day totals (hourly_unavailable, ok) is one row on hour 0. Rows of other hours that
  // were opened before the day was known to be a day-level one never close, so they are removed.
  dropSupersededHours(from: string, to: string): Promise<void>;
  suspectHours(from: string, to: string): Promise<SuspectHour[]>;
  recordReconciliation(run: ReconciliationRun): Promise<void>;
  // Takes the oldest queued Run now request and marks it running; null when none is waiting.
  claimReconcileRequest(): Promise<ReconcileRequest | null>;
  finishReconcileRequest(id: string, status: "done" | "failed", error: string | null): Promise<void>;
  // The picked hours whose pulls are not on a queue yet, oldest first.
  openHourSyncs(): Promise<HourSyncRequest[]>;
  finishHourSyncs(ids: readonly string[]): Promise<void>;
  plannedAccountIds(kind: BackfillKind): Promise<ReadonlySet<string>>;
  createBackfillPlan(plan: BackfillPlan): Promise<void>;
  openBackfillDays(adAccountId?: string): Promise<BackfillDay[]>;
  completeFinishedPlans(): Promise<number>;
  activeCredentials(): Promise<DiscoveryCredential[]>;
  upsertDiscoveredAccount(
    credential: DiscoveryCredential,
    account: DiscoveredAccount,
    seenSpendAt: Date | null,
  ): Promise<SavedAccount>;
  // Writes what the listing says about the accounts this credential owns. Null, and nothing written, when the
  // credential was rotated or stopped while it was being listed.
  saveAccountStatuses(
    credential: DiscoveryCredential,
    listing: AccountListing,
    checkedAt: Date,
  ): Promise<AccountStatusChanges | null>;
  openUntrackedAlert(adAccountId: string, platform: string): Promise<boolean>;
  resolveUntrackedAlerts(adAccountIds: readonly string[]): Promise<number>;
  resolveTrackedAccountAlerts(): Promise<number>;
}
