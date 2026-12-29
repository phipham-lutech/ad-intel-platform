import type { Provider } from "../connections.schemas";
import type { DiscoveredAccount } from "./platform-connector";

export const CREDENTIAL_REPOSITORY = Symbol("CREDENTIAL_REPOSITORY");

export interface CredentialRecord {
  readonly id: string;
  readonly provider: Provider;
  readonly kind: string;
  readonly label: string;
  readonly status: "active" | "error" | "disabled";
  readonly lastErrorCode: string | null;
  readonly lastErrorAt: Date | null;
  readonly rotatedAt: Date | null;
  readonly createdAt: Date;
}

export interface CredentialWrite {
  readonly provider: Provider;
  readonly kind: string;
  readonly label: string;
  readonly secretEnc: string;
  readonly meta: Readonly<Record<string, string>>;
  readonly accounts: readonly DiscoveredAccount[];
  readonly now: Date;
}

export type CredentialSwitch = "active" | "disabled";

// create and replace store the secret and upsert the discovered Ad Accounts in one transaction. replace keeps the
// credential id and never deletes an Ad Account, so every fact row keeps its ad_account_id.
// setStatus to active also forgets the last error. remove detaches the Ad Accounts and keeps them with their history
// and tracking choice, so a later credential that lists them takes them over.
export interface CredentialRepository {
  list(): Promise<CredentialRecord[]>;
  find(id: string): Promise<CredentialRecord | null>;
  // The encrypted secret, apart from the record so that no list or view can carry it.
  secretOf(id: string): Promise<string | null>;
  create(write: CredentialWrite): Promise<CredentialRecord>;
  replace(id: string, write: CredentialWrite): Promise<CredentialRecord | null>;
  setStatus(id: string, status: CredentialSwitch): Promise<CredentialRecord | null>;
  remove(id: string): Promise<boolean>;
}
