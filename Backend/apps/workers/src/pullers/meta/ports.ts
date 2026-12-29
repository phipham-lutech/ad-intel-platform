import type { MetaPullKind } from "./job-data";
import type { MetaCredential, MetaErrorRef } from "@adintel/platform-clients";

export interface MetaAdAccount {
  id: string;
  externalId: string;
  currency: string;
  timezone: string;
  isTracked: boolean;
  credentialId: string | null;
}

export interface MetaAccountDirectory {
  find(externalId: string): Promise<MetaAdAccount | null>;
}

export type MetaCredentialLookup =
  | { status: "active"; credential: MetaCredential; secretEnc: string }
  | { status: "unusable"; reason: "error" | "disabled" | "missing" };

export interface CredentialFailure {
  at: Date;
  ref: MetaErrorRef;
  message: string;
  // The stored (still encrypted) secret Meta refused.
  secretEnc: string;
}

export class CredentialUnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialUnreadableError";
  }
}

export interface MetaCredentialSource {
  load(credentialId: string): Promise<MetaCredentialLookup>;
  markFailed(credentialId: string, failure: CredentialFailure): Promise<void>;
  // The stored secret itself is unusable, so Meta was never asked and there is no Meta error to keep.
  markUnreadable(credentialId: string, at: Date, message: string): Promise<void>;
}

export interface PendingWatermark {
  adAccountId: string;
  reportingDate: string;
  hours: number[];
  kind: MetaPullKind;
  hourlyUnavailable: boolean;
}

export interface WatermarkStore {
  markPending(input: PendingWatermark): Promise<void>;
}

// External ids of the Campaigns of an Ad Account that delivery created and no structure payload has named yet
export interface UnlistedCampaignSource {
  find(adAccountId: string, limit: number): Promise<string[]>;
}

export interface FxRateLookup {
  hasOfficialRate(currency: string, date: string): Promise<boolean>;
}

export interface SqlExecutor {
  query(text: string, params: readonly unknown[]): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}
