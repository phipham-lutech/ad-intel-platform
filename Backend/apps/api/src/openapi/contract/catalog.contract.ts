import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import {
  COHORT_AGE_VALUES,
  CursorQuery,
  cursorPage,
  dateProperty,
  dateTimeProperty,
  itemList,
  OS_VALUES,
  osProperty,
  platformProperty,
  UUID_EXAMPLE,
  uuidProperty,
} from "./common.dto";

import type { CohortAge, Os } from "./common.dto";

export const MONETIZATION_VALUES = ["iaa", "iap", "sub", "hybrid"] as const;
export type Monetization = (typeof MONETIZATION_VALUES)[number];
export const ADJUST_TOKEN_SOURCE_VALUES = ["auto", "manual"] as const;
export type AdjustTokenSource = (typeof ADJUST_TOKEN_SOURCE_VALUES)[number];
const CREDENTIAL_STATUS_VALUES = ["active", "error", "disabled"] as const;
const CREDENTIAL_SETTABLE_STATUS_VALUES = ["active", "disabled"] as const;
export const CREDENTIAL_PROVIDER_VALUES = [
  "meta",
  "google",
  "tiktok",
  "adjust",
  "ads_management",
  "anthropic",
  "gemini",
  "gemini_gateway",
  "openai",
] as const;
const NAMING_STATUS_VALUES = ["draft", "active", "retired"] as const;

const STORE_ID_DESCRIPTION = "Store ID: the Google Play package on Android, the App Store number on iOS";

// An Ad Account that runs at least one Campaign of the App.
export class AppAdAccount {
  @uuidProperty()
  id!: string;

  @platformProperty()
  platform!: string;

  @ApiProperty({ type: String, example: "act_1234567890" })
  external_id!: string;

  @ApiProperty({ type: String, example: "LT Games VN 01" })
  name!: string;

  @ApiProperty({ type: Boolean, example: true })
  is_tracked!: boolean;

  @ApiProperty({ type: Number, minimum: 1, example: 12, description: "Campaigns of the App in this Ad Account" })
  campaign_count!: number;
}

export class App {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, description: STORE_ID_DESCRIPTION, example: "com.lutech.bubbleshooter" })
  store_id!: string;

  @osProperty()
  os!: Os;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  name!: string;

  // null for an App discovered from a Campaign until an admin sets it; Evaluation skips it until then. Not a schema
  // description: swagger would copy it onto the shared Monetization enum.
  @ApiProperty({
    enum: MONETIZATION_VALUES,
    enumName: "Monetization",
    nullable: true,
    example: "iaa",
  })
  monetization!: Monetization | null;

  @ApiProperty({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  cohort_primary_age!: CohortAge;

  @ApiProperty({ type: String, nullable: true, example: "a1b2c3d4e5f6" })
  adjust_app_token!: string | null;

  // auto: matched with Adjust by Store ID and OS or by Campaign ID; manual: set by an admin. null without a token.
  @ApiProperty({ enum: ADJUST_TOKEN_SOURCE_VALUES, enumName: "AdjustTokenSource", nullable: true, example: "auto" })
  adjust_token_source!: AdjustTokenSource | null;

  @ApiProperty({ type: Number, minimum: 0, example: 24, description: "Campaigns mapped to the App" })
  campaign_count!: number;

  // Most Campaigns first, then by name.
  @ApiProperty({ type: () => AppAdAccount, isArray: true })
  ad_accounts!: AppAdAccount[];
}

export const AppPage = cursorPage(App, "AppPage");

export class AppInput {
  @ApiProperty({ type: String, description: STORE_ID_DESCRIPTION, example: "com.lutech.bubbleshooter" })
  store_id!: string;

  @osProperty()
  os!: Os;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  name!: string;

  @ApiProperty({ enum: MONETIZATION_VALUES, enumName: "Monetization", example: "iaa" })
  monetization!: Monetization;

  @ApiPropertyOptional({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  cohort_primary_age?: CohortAge;
}

const PRICE_BASIS_VALUES = ["gross_incl_tax", "gross_excl_tax", "net"] as const;
const REVENUE_STREAM_VALUES = ["iap", "sub"] as const;
const RATE_PATTERN = "^0(\\.\\d{1,4})?$";

// One store fee of an App from an install day on (ADR 0012).
export class StoreFee {
  @ApiProperty({ enum: REVENUE_STREAM_VALUES, enumName: "RevenueStream", example: "iap" })
  stream!: (typeof REVENUE_STREAM_VALUES)[number];

  @dateProperty("2026-01-01")
  effective_from!: string;

  @ApiProperty({
    type: String,
    pattern: RATE_PATTERN,
    description: "Share kept by the store, 0 to < 1",
    example: "0.15",
  })
  rate!: string;
}

export class RevenueSettingsInput {
  @ApiProperty({
    enum: PRICE_BASIS_VALUES,
    enumName: "PriceBasis",
    description: "What the app sends to Adjust as revenue: the price with tax, without tax, or the proceeds it keeps",
    example: "gross_incl_tax",
  })
  price_basis!: (typeof PRICE_BASIS_VALUES)[number];

  @ApiProperty({ type: String, pattern: RATE_PATTERN, description: "Blended VAT/GST in the price", example: "0.1" })
  tax_rate!: string;

  @ApiProperty({ type: String, pattern: RATE_PATTERN, example: "0.02" })
  refund_rate!: string;

  @ApiProperty({
    type: Boolean,
    description: "The app's Adjust revenue events were checked to be real purchases; IAP does not count until then",
    example: false,
  })
  iap_verified!: boolean;

  @ApiProperty({
    type: () => StoreFee,
    isArray: true,
    description: "Store fee schedule. Before a stream's first row: 30%, or 15% for an Android subscription",
  })
  fees!: StoreFee[];
}

export class RevenueSettings extends RevenueSettingsInput {
  @uuidProperty()
  app_id!: string;
}

export class AdAccount {
  @uuidProperty()
  id!: string;

  @platformProperty()
  platform!: string;

  @ApiProperty({ type: String, example: "act_1234567890" })
  external_id!: string;

  @ApiProperty({ type: String, example: "LT Games VN 01" })
  name!: string;

  @ApiProperty({ type: String, pattern: "^[A-Z]{3}$", example: "VND" })
  currency!: string;

  @ApiProperty({ type: String, example: "Asia/Ho_Chi_Minh" })
  timezone!: string;

  @ApiProperty({ type: Boolean, example: true })
  is_tracked!: boolean;

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: UUID_EXAMPLE })
  credential_id!: string | null;

  @dateTimeProperty(undefined, true)
  last_seen_spend_at!: string | null;

  @ApiProperty({
    type: String,
    enum: ["active", "inactive", "unknown"],
    example: "active",
    description:
      "What the platform says about the account, read when its credential is created or rotated and " +
      "every 6 hours after that. An inactive account (disabled, suspended, closed or no longer listed) is not " +
      "scheduled even when is_tracked is true.",
  })
  platform_status!: "active" | "inactive" | "unknown";

  @ApiProperty({ type: String, nullable: true, example: "META_ACCOUNT_STATUS_2" })
  platform_status_reason!: string | null;

  @dateTimeProperty(undefined, true)
  status_checked_at!: string | null;
}

export class AdAccountPage extends cursorPage(AdAccount, "AdAccountPageBase") {
  @ApiProperty({ type: Number, example: 42, description: "Accounts matching the filter, across all pages" })
  total!: number;
}

export class AdAccountSummary {
  @ApiProperty({ type: Number, minimum: 0, example: 60, description: "Every Ad Account; list filters do not apply" })
  total!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 45, description: "The platform reports the account active" })
  active!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 12, description: "The platform reports the account inactive" })
  inactive!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 3, description: "No status read from the platform yet" })
  unknown!: number;

  @ApiProperty({
    type: Number,
    minimum: 0,
    example: 38,
    description: "Accounts with is_tracked true, whatever their platform status",
  })
  tracked!: number;
}

export class AdAccountListQuery extends CursorQuery {
  @ApiPropertyOptional({ type: String, example: "meta" })
  platform?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: "Filter by tracking state; tracked and active accounts come first",
  })
  is_tracked?: boolean;

  @ApiPropertyOptional({
    type: String,
    description: "Search the account name, its platform id (customer / advertiser / act_ id) or its credential label",
  })
  q?: string;
}

export class AdAccountBulkTrack {
  @ApiProperty({ type: Boolean, example: true, description: "The tracking state to set" })
  is_tracked!: boolean;

  @ApiPropertyOptional({ type: String, example: "google" })
  platform?: string;

  @ApiPropertyOptional({ type: String, description: "Same search as the list" })
  q?: string;

  @ApiPropertyOptional({ type: Boolean, description: "Only accounts in this tracking state, as in the list filter" })
  current_is_tracked?: boolean;
}

export class AdAccountBulkTrackResult {
  @ApiProperty({ type: Number, example: 12, description: "Accounts whose tracking state changed" })
  updated!: number;
}

export class AdAccountUpdate {
  @ApiProperty({ type: Boolean, example: true })
  is_tracked!: boolean;
}

export class Credential {
  @uuidProperty()
  id!: string;

  @ApiProperty({ enum: CREDENTIAL_PROVIDER_VALUES, enumName: "CredentialProvider", example: "meta" })
  provider!: (typeof CREDENTIAL_PROVIDER_VALUES)[number];

  @ApiProperty({ type: String, example: "system_user_token" })
  kind!: string;

  @ApiProperty({ type: String, example: "Meta system user" })
  label!: string;

  @ApiProperty({ enum: CREDENTIAL_STATUS_VALUES, enumName: "CredentialStatus", example: "active" })
  status!: (typeof CREDENTIAL_STATUS_VALUES)[number];

  @ApiProperty({ type: String, nullable: true, example: null, description: "Platform error code when status=error" })
  last_error_code!: string | null;

  @dateTimeProperty(undefined, true)
  last_error_at!: string | null;

  @dateTimeProperty(undefined, true)
  rotated_at!: string | null;

  @dateTimeProperty()
  created_at!: string;
}

export const CredentialList = itemList(Credential, "CredentialList");

export class CredentialInput {
  @ApiProperty({ enum: CREDENTIAL_PROVIDER_VALUES, enumName: "CredentialProvider", example: "meta" })
  provider!: (typeof CREDENTIAL_PROVIDER_VALUES)[number];

  @ApiProperty({ type: String, example: "system_user_token" })
  kind!: string;

  @ApiProperty({ type: String, example: "Meta system user" })
  label!: string;

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "string" },
    example: { access_token: "EAAB..." },
    description: "Write-only secret fields; never returned",
    writeOnly: true,
  })
  secret!: Record<string, string>;
}

export class CredentialUpdate {
  @ApiProperty({
    enum: CREDENTIAL_SETTABLE_STATUS_VALUES,
    enumName: "CredentialSettableStatus",
    example: "disabled",
    description: "Only an admin can turn a credential off or on; error is set by the system",
  })
  status!: (typeof CREDENTIAL_SETTABLE_STATUS_VALUES)[number];
}

export class AdjustMapping {
  @uuidProperty()
  app_id!: string;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  app_name!: string;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", example: "android" })
  os!: Os;

  @ApiProperty({ type: String, nullable: true, example: "a1b2c3d4e5f6" })
  adjust_app_token!: string | null;

  // auto: matched with Adjust by Store ID and OS or by Campaign ID; manual: set by an admin. null without a token.
  @ApiProperty({ enum: ADJUST_TOKEN_SOURCE_VALUES, enumName: "AdjustTokenSource", nullable: true, example: "auto" })
  adjust_token_source!: AdjustTokenSource | null;
}

export const AdjustMappingList = itemList(AdjustMapping, "AdjustMappingList");

export class AdjustMappingInput {
  @ApiProperty({ type: String, example: "a1b2c3d4e5f6" })
  adjust_app_token!: string;
}

export class AdjustTokenCandidate {
  @ApiProperty({ type: String, example: "a1b2c3d4e5f6" })
  adjust_app_token!: string;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  adjust_app_name!: string;

  @ApiProperty({ type: Boolean, description: "Adjust lists this app under the Store ID and OS of the App" })
  same_store_id!: boolean;

  @ApiProperty({
    type: Number,
    minimum: 0,
    example: 22,
    description: "Campaigns of the App this Adjust app counted installs for in the last 365 days",
  })
  campaign_count!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 8599, description: "Installs of those Campaigns" })
  install_count!: number;
}

export class AdjustTokenMatch extends AdjustTokenCandidate {
  @uuidProperty()
  app_id!: string;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  app_name!: string;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", example: "android" })
  os!: Os;
}

export class AdjustUnmatchedApp {
  @uuidProperty()
  app_id!: string;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  app_name!: string;

  @ApiProperty({ type: String, description: STORE_ID_DESCRIPTION, example: "com.lutech.bubbleshooter" })
  store_id!: string;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", example: "android" })
  os!: Os;

  // Empty when nothing in Adjust points at the App.
  @ApiProperty({ type: () => AdjustTokenCandidate, isArray: true })
  candidates!: AdjustTokenCandidate[];
}

export class AdjustTokenSync {
  // Saved already.
  @ApiProperty({ type: () => AdjustTokenMatch, isArray: true })
  matched!: AdjustTokenMatch[];

  // Still without a token: nothing was found, or the evidence is not clear enough to choose for an admin.
  @ApiProperty({ type: () => AdjustUnmatchedApp, isArray: true })
  unmatched!: AdjustUnmatchedApp[];
}

export class NamingField {
  @ApiProperty({ type: String, example: "concept" })
  attribute!: string;

  @ApiProperty({ type: Number, example: 2, description: "Zero-based token position in the split name" })
  position!: number;
}

export class NamingConvention {
  @uuidProperty()
  id!: string;

  @uuidProperty()
  ad_account_id!: string;

  @ApiProperty({ type: Number, example: 3 })
  version!: number;

  @ApiProperty({ type: String, example: "_" })
  separator!: string;

  @ApiProperty({ type: () => NamingField, isArray: true })
  fields!: NamingField[];

  @ApiProperty({ enum: NAMING_STATUS_VALUES, enumName: "NamingConventionStatus", example: "active" })
  status!: (typeof NAMING_STATUS_VALUES)[number];

  @dateTimeProperty()
  created_at!: string;
}

export const NamingConventionList = itemList(NamingConvention, "NamingConventionList");

export class NamingConventionQuery {
  @ApiPropertyOptional({ type: String, format: "uuid" })
  ad_account_id?: string;
}

export class NamingConventionInput {
  @uuidProperty()
  ad_account_id!: string;

  @ApiProperty({ type: String, example: "_" })
  separator!: string;

  @ApiProperty({ type: () => NamingField, isArray: true })
  fields!: NamingField[];
}

export class NamingPreviewRequest {
  @ApiProperty({ type: String, example: "BS_UGC_hook-question_9x16_v2" })
  name!: string;
}

export class NamingPreview {
  @ApiProperty({ type: Boolean, example: true })
  matched!: boolean;

  @ApiProperty({ type: "object", additionalProperties: { type: "string" }, example: { concept: "hook-question" } })
  attributes!: Record<string, string>;
}

export class UnmappedCampaign {
  @uuidProperty()
  id!: string;

  @platformProperty()
  platform!: string;

  @ApiProperty({ type: String, example: "BS_AND_VN_AEO_1212" })
  name!: string;

  @ApiProperty({ type: String, example: "LT Games VN 01" })
  ad_account_name!: string;
}

export class UnmappedCampaignPage extends cursorPage(UnmappedCampaign, "UnmappedCampaignPageBase") {
  @ApiProperty({ type: Number, example: 42, description: "Unmapped Campaigns with Delivery, across all pages" })
  total!: number;
}

export class CampaignAppAssignment {
  @uuidProperty()
  app_id!: string;
}

export class CampaignAppMapping {
  @uuidProperty()
  campaign_id!: string;

  @uuidProperty()
  app_id!: string;

  @ApiProperty({ enum: ["platform", "manual"], enumName: "AppMappingSource", example: "manual" })
  app_mapping_source!: "platform" | "manual";
}
