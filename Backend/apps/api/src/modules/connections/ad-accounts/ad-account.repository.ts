export const AD_ACCOUNT_REPOSITORY = Symbol("AD_ACCOUNT_REPOSITORY");

export interface AdAccountRecord {
  readonly id: string;
  readonly platform: string;
  readonly externalId: string;
  readonly name: string;
  readonly currency: string;
  readonly timezone: string;
  readonly isTracked: boolean;
  readonly credentialId: string | null;
  readonly lastSeenSpendAt: Date | null;
  readonly platformStatus: "active" | "inactive" | "unknown";
  readonly platformStatusReason: string | null;
  readonly statusCheckedAt: Date | null;
}

export interface AdAccountFilter {
  readonly platform: string | undefined;
  readonly isTracked: boolean | undefined;
  // Matches the account name, its platform id (Google customer id, TikTok advertiser id, Meta act_ id) or the label
  // of the credential that discovered it.
  readonly search: string | undefined;
}

export interface AdAccountListQuery extends AdAccountFilter {
  readonly offset: number;
  readonly limit: number;
}

// Active, inactive and unknown add up to total; tracked is a separate choice and overlaps all three.
export interface AdAccountSummary {
  readonly total: number;
  readonly active: number;
  readonly inactive: number;
  readonly unknown: number;
  readonly tracked: number;
}

export interface AdAccountRepository {
  // Tracked accounts first, then by platform status (active, unknown, inactive), then the latest Spend.
  list(query: AdAccountListQuery): Promise<AdAccountRecord[]>;
  count(filter: AdAccountFilter): Promise<number>;
  summary(): Promise<AdAccountSummary>;
  // Returns how many accounts actually changed state. Turning tracking on skips an account the platform reports
  // inactive: it would be tracked and never pulled.
  setTrackedMany(filter: AdAccountFilter, isTracked: boolean): Promise<number>;
  setTracked(id: string, isTracked: boolean): Promise<AdAccountRecord | null>;
}
