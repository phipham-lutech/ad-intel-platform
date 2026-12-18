import type { AdjustTokenSource } from "../../../openapi/contract/catalog.contract";
import type { CohortAge, Os } from "../../../openapi/contract/common.dto";
import type { AppScope } from "../../iam/rbac/app-scope";

export const APP_REPOSITORY = Symbol("APP_REPOSITORY");

export type Monetization = "iaa" | "iap" | "sub" | "hybrid";

export interface AppRecord {
  readonly id: string;
  readonly storeId: string;
  readonly os: Os;
  readonly name: string;
  // null for an App discovered from a Campaign that an admin has not set up yet.
  readonly monetization: Monetization | null;
  readonly cohortPrimaryAge: CohortAge;
  readonly adjustAppToken: string | null;
  readonly adjustTokenSource: AdjustTokenSource | null;
  readonly campaignCount: number;
  // The Ad Accounts that run its Campaigns, most Campaigns first.
  readonly adAccounts: readonly AppAdAccountRecord[];
}

export interface AppAdAccountRecord {
  readonly id: string;
  readonly platform: string;
  readonly externalId: string;
  readonly name: string;
  readonly isTracked: boolean;
  readonly campaignCount: number;
}

export interface AppWrite {
  readonly storeId: string;
  readonly os: Os;
  readonly name: string;
  readonly monetization: Monetization;
  // Left out on an update, the App keeps its own; left out on a create, the column default (d7) applies.
  readonly cohortPrimaryAge: CohortAge | undefined;
}

export type AppWriteResult =
  | { readonly status: "saved"; readonly app: AppRecord }
  | { readonly status: "missing" }
  | { readonly status: "duplicate" };

export interface AppRepository {
  // Ordered by name, OS and id; offset and limit page through it.
  list(scope: AppScope, offset: number, limit: number): Promise<AppRecord[]>;
  create(write: AppWrite): Promise<AppWriteResult>;
  update(id: string, write: AppWrite): Promise<AppWriteResult>;
}
