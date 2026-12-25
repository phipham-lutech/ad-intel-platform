import type { LookbackTier } from "../../runtime/lookback";

export const GOOGLE_PLATFORM = "google";

export type GoogleCredentialStatus = "active" | "error" | "disabled";

export interface GoogleCredentialRecord {
  id: string;
  status: GoogleCredentialStatus;
  secretEnc: string;
  meta: Record<string, unknown>;
}

export interface GoogleAccountRecord {
  adAccountId: string;
  externalId: string;
  currency: string;
  timezone: string;
  isTracked: boolean;
  credential: GoogleCredentialRecord | null;
}

export interface GoogleAccountStore {
  findAccount(externalId: string): Promise<GoogleAccountRecord | null>;
  markCredentialError(credentialId: string, errorCode: string): Promise<void>;
  hasOfficialFxRate(currency: string, reportingDate: string): Promise<boolean>;
}

export type PullKind = "delivery" | "delivery_country" | "structure";

export interface PendingWatermarks {
  adAccountId: string;
  reportingDate: string;
  hours: readonly number[];
  kind: PullKind;
  fxProvisional: boolean;
  hourlyUnavailable: boolean;
}

export interface WatermarkWriter {
  markPending(input: PendingWatermarks): Promise<void>;
}

export type { LookbackTier };

export type GooglePullResult =
  | {
      status: "published" | "unchanged";
      kind: PullKind;
      tier: LookbackTier;
      hours: number[];
      granularity: "hourly" | "daily" | "structure";
      rows: number;
      pages: number;
      payloads: number;
      published: number;
    }
  | { status: "skipped"; reason: "account_not_tracked" | "nothing_to_pull" };
