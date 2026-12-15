export const REVENUE_SETTINGS_REPOSITORY = Symbol("REVENUE_SETTINGS_REPOSITORY");

export const PRICE_BASIS_VALUES = ["gross_incl_tax", "gross_excl_tax", "net"] as const;
export type PriceBasis = (typeof PRICE_BASIS_VALUES)[number];

export const REVENUE_STREAM_VALUES = ["iap", "sub"] as const;
export type RevenueStream = (typeof REVENUE_STREAM_VALUES)[number];

export interface StoreFeeRecord {
  readonly stream: RevenueStream;
  // YYYY-MM-DD: the install day from which the rate applies.
  readonly effectiveFrom: string;
  // A decimal string, 0 <= rate < 1.
  readonly rate: string;
}

// How the IAP and Subscription Revenue Adjust reports for an App becomes the money it keeps (ADR 0012). The database's
// counted_revenue function reads the same rows; rates travel as decimal strings so nothing is rounded on the way.
export interface RevenueSettingsRecord {
  readonly priceBasis: PriceBasis;
  readonly taxRate: string;
  readonly refundRate: string;
  readonly iapVerified: boolean;
  // Ordered by stream, then day.
  readonly fees: readonly StoreFeeRecord[];
}

export interface RevenueSettingsRepository {
  // undefined: no such App. null: the App has no settings stored and runs on the defaults.
  find(appId: string): Promise<RevenueSettingsRecord | null | undefined>;
  // Replaces the settings and the whole fee schedule in one transaction. false: no such App.
  save(appId: string, settings: RevenueSettingsRecord): Promise<boolean>;
}
