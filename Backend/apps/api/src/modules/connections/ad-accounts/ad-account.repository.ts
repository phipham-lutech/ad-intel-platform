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
}

export interface AdAccountListQuery {
  readonly platform: string | undefined;
  readonly isTracked: boolean | undefined;
  readonly offset: number;
  readonly limit: number;
}

export interface AdAccountRepository {
  // Untracked accounts that have Spend come first so an admin sees what is missing from tracking.
  list(query: AdAccountListQuery): Promise<AdAccountRecord[]>;
  setTracked(id: string, isTracked: boolean): Promise<AdAccountRecord | null>;
}
