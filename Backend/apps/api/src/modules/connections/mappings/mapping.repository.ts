import type { AdjustTokenSource } from "../../../openapi/contract/catalog.contract";
import type { AppScope } from "../../iam/rbac/app-scope";

export const MAPPING_REPOSITORY = Symbol("MAPPING_REPOSITORY");

export type MappingSource = "platform" | "manual";

export interface AdjustMappingRecord {
  readonly appId: string;
  readonly appName: string;
  readonly os: "android" | "ios";
  readonly adjustAppToken: string | null;
  readonly adjustTokenSource: AdjustTokenSource | null;
}

export interface AppWithoutTokenRecord {
  readonly appId: string;
  readonly name: string;
  readonly storeId: string;
  readonly os: "android" | "ios";
}

export interface CampaignMappingRow {
  readonly id: string;
  readonly appId: string | null;
  readonly source: MappingSource;
}

export interface UnmappedCampaignRecord {
  readonly id: string;
  readonly platform: string;
  readonly name: string;
  readonly adAccountName: string;
}

export interface UnmappedCampaignPage {
  readonly rows: UnmappedCampaignRecord[];
  readonly total: number;
}

export type AlertKind = "unmapped_campaign" | "app_mapping_conflict";

export type SetAdjustTokenResult =
  { status: "ok"; mapping: AdjustMappingRecord } | { status: "app_missing" } | { status: "token_in_use" };

// One transaction around a Campaign. The service decides, the transaction only reads and writes, and anything it
// publishes before returning is rolled back with the rows if the publish fails.
export interface MappingTransaction {
  lockCampaign(id: string): Promise<CampaignMappingRow | null>;
  appExists(id: string): Promise<boolean>;
  setCampaignApp(id: string, appId: string | null, source: MappingSource): Promise<void>;
  resolveAlerts(campaignId: string, kinds: readonly AlertKind[]): Promise<void>;
  openConflictAlert(ref: { campaign_id: string; manual_app_id: string | null; platform_app_id: string }): Promise<void>;
}

export interface MappingRepository {
  listAdjustMappings(scope: AppScope): Promise<AdjustMappingRecord[]>;
  setAdjustToken(appId: string, token: string): Promise<SetAdjustTokenResult>;
  listAppsWithoutAdjustToken(): Promise<AppWithoutTokenRecord[]>;
  heldAdjustTokens(): Promise<Set<string>>;
  // The App of each Campaign ID; an ID two platforms use for different Apps is left out.
  appsOfCampaigns(externalIds: readonly string[]): Promise<Map<string, string>>;
  // Saves them as matched, not typed, and answers the Apps that got theirs. A token saved meanwhile stays.
  saveMatchedAdjustTokens(matches: readonly { appId: string; appToken: string }[]): Promise<string[]>;
  // Campaigns without an App that had Delivery in the last `days` days, the most Spend first.
  listUnmappedCampaigns(days: number, offset: number, limit: number): Promise<UnmappedCampaignPage>;
  transaction<T>(work: (tx: MappingTransaction) => Promise<T>): Promise<T>;
}
