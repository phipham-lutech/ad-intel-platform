import type { TiktokKind } from "./tiers";

export type CredentialStatus = "active" | "error" | "disabled";

export interface TiktokAccount {
  timezone: string;
  accessToken: string;
  // null when the Ad Account has no credential attached: nothing can be pulled for it.
  credential: { id: string; status: CredentialStatus } | null;
}

// Resolves a tracked Ad Account by its TikTok advertiser id; null when the account is not tracked.
export interface TiktokAccountDirectory {
  find(advertiserId: string): Promise<TiktokAccount | null>;
}

// Flags a credential TikTok no longer accepts so no job of an account behind it runs until it is replaced (spec 15).
export interface CredentialRegistry {
  markError(credentialId: string, reason: string): Promise<void>;
}

export interface PendingWatermark {
  source: "tiktok";
  accountId: string;
  reportingDate: string;
  kind: TiktokKind;
  hours: number[];
  hourlyUnavailable: boolean;
}

// Records that a pull started: one row per Reporting Hour, created as pending and never downgraded (the writer in
// data-core turns it into ok once the batch is stored).
export interface WatermarkStore {
  markPending(entry: PendingWatermark): Promise<void>;
}

export type TiktokRead = (path: string, query: Record<string, string>) => Promise<unknown>;
