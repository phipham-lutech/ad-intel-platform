import { Body, Controller, HttpStatus, Param, Query } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import {
  COHORT_AGE_VALUES,
  CursorQuery,
  cursorPage,
  dateTimeProperty,
  itemList,
  OS_VALUES,
  osProperty,
  platformProperty,
  UUID_EXAMPLE,
  uuidProperty,
} from "./common.dto";
import { ContractTag, Endpoint, notImplemented } from "./endpoint";
import { Authenticated, RequirePermission } from "../../modules/iam/rbac/access.decorators";

import type { CohortAge, CursorPage, ItemList, Os } from "./common.dto";

const MONETIZATION_VALUES = ["iaa", "iap", "sub", "hybrid"] as const;
const CREDENTIAL_STATUS_VALUES = ["active", "error", "disabled"] as const;
const CREDENTIAL_PROVIDER_VALUES = ["meta", "google", "tiktok", "adjust", "ads_management"] as const;
const NAMING_STATUS_VALUES = ["draft", "active", "retired"] as const;
const ID_PARAM = { id: { format: "uuid" as const } };

export class App {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "com.lutech.bubbleshooter" })
  bundle_id!: string;

  @osProperty()
  os!: Os;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  name!: string;

  @ApiProperty({ enum: MONETIZATION_VALUES, enumName: "Monetization", example: "iaa" })
  monetization!: (typeof MONETIZATION_VALUES)[number];

  @ApiProperty({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  cohort_primary_age!: CohortAge;

  @ApiProperty({ type: String, nullable: true, example: "a1b2c3d4e5f6" })
  adjust_app_token!: string | null;
}

export const AppPage = cursorPage(App, "AppPage");

export class AppInput {
  @ApiProperty({ type: String, example: "com.lutech.bubbleshooter" })
  bundle_id!: string;

  @osProperty()
  os!: Os;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  name!: string;

  @ApiProperty({ enum: MONETIZATION_VALUES, enumName: "Monetization", example: "iaa" })
  monetization!: (typeof MONETIZATION_VALUES)[number];

  @ApiPropertyOptional({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  cohort_primary_age?: CohortAge;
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
}

export const AdAccountPage = cursorPage(AdAccount, "AdAccountPage");

export class AdAccountListQuery extends CursorQuery {
  @ApiPropertyOptional({ type: String, example: "meta" })
  platform?: string;

  @ApiPropertyOptional({ type: Boolean, description: "Filter by tracking state; untracked accounts with Spend first" })
  is_tracked?: boolean;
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

export class AdjustMapping {
  @uuidProperty()
  app_id!: string;

  @ApiProperty({ type: String, example: "Bubble Shooter" })
  app_name!: string;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", example: "android" })
  os!: Os;

  @ApiProperty({ type: String, nullable: true, example: "a1b2c3d4e5f6" })
  adjust_app_token!: string | null;
}

export const AdjustMappingList = itemList(AdjustMapping, "AdjustMappingList");

export class AdjustMappingInput {
  @ApiProperty({ type: String, example: "a1b2c3d4e5f6" })
  adjust_app_token!: string;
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

@ContractTag("catalog")
@Controller()
export class CatalogContractController {
  @Authenticated()
  @Endpoint.get("apps", { operationId: "listApps", summary: "Apps in the user's App Scope", response: AppPage })
  listApps(@Query() query: CursorQuery): CursorPage<App> {
    return notImplemented({ query });
  }

  @RequirePermission("connections.manage")
  @Endpoint.post("apps", { operationId: "createApp", summary: "Register an App", response: App })
  createApp(@Body() body: AppInput): App {
    return notImplemented({ body });
  }

  @RequirePermission("connections.manage")
  @Endpoint.put("apps/:id", { operationId: "updateApp", summary: "Update an App", response: App, params: ID_PARAM })
  updateApp(@Param("id") id: string, @Body() body: AppInput): App {
    return notImplemented({ id, body });
  }

  @RequirePermission("connections.view")
  @Endpoint.get("ad-accounts", {
    operationId: "listAdAccounts",
    summary: "Ad Accounts discovered by credentials",
    response: AdAccountPage,
  })
  listAdAccounts(@Query() query: AdAccountListQuery): CursorPage<AdAccount> {
    return notImplemented({ query });
  }

  @RequirePermission("connections.manage")
  @Endpoint.patch("ad-accounts/:id", {
    operationId: "updateAdAccount",
    summary: "Track or untrack an Ad Account",
    response: AdAccount,
    params: ID_PARAM,
  })
  updateAdAccount(@Param("id") id: string, @Body() body: AdAccountUpdate): AdAccount {
    return notImplemented({ id, body });
  }

  @RequirePermission("connections.view")
  @Endpoint.get("credentials", { operationId: "listCredentials", summary: "Credentials", response: CredentialList })
  listCredentials(): ItemList<Credential> {
    return notImplemented();
  }

  @RequirePermission("connections.manage")
  @Endpoint.post("credentials", {
    operationId: "createCredential",
    summary: "Validate with the platform, encrypt and store (step-up)",
    response: Credential,
  })
  createCredential(@Body() body: CredentialInput): Credential {
    return notImplemented({ body });
  }

  @RequirePermission("connections.manage")
  @Endpoint.put("credentials/:id", {
    operationId: "replaceCredential",
    summary: "Replace a credential secret (step-up)",
    response: Credential,
    params: ID_PARAM,
  })
  replaceCredential(@Param("id") id: string, @Body() body: CredentialInput): Credential {
    return notImplemented({ id, body });
  }

  @RequirePermission("connections.view")
  @Endpoint.get("adjust-mappings", {
    operationId: "listAdjustMappings",
    summary: "App and OS to Adjust app token",
    response: AdjustMappingList,
  })
  listAdjustMappings(): ItemList<AdjustMapping> {
    return notImplemented();
  }

  @RequirePermission("connections.manage")
  @Endpoint.put("adjust-mappings/:app_id", {
    operationId: "updateAdjustMapping",
    summary: "Set the Adjust app token of an App",
    response: AdjustMapping,
    params: { app_id: { format: "uuid" } },
  })
  updateAdjustMapping(@Param("app_id") appId: string, @Body() body: AdjustMappingInput): AdjustMapping {
    return notImplemented({ appId, body });
  }

  @RequirePermission("connections.manage")
  @Endpoint.put("campaigns/:id/app", {
    operationId: "assignCampaignApp",
    summary: "Assign an App to an Unmapped Campaign",
    response: CampaignAppMapping,
    params: ID_PARAM,
  })
  assignCampaignApp(@Param("id") id: string, @Body() body: CampaignAppAssignment): CampaignAppMapping {
    return notImplemented({ id, body });
  }

  @RequirePermission("connections.view")
  @Endpoint.get("naming-conventions", {
    operationId: "listNamingConventions",
    summary: "Naming Convention versions",
    response: NamingConventionList,
  })
  listNamingConventions(@Query() query: NamingConventionQuery): ItemList<NamingConvention> {
    return notImplemented({ query });
  }

  @RequirePermission("connections.manage")
  @Endpoint.post("naming-conventions", {
    operationId: "createNamingConvention",
    summary: "Create a new Naming Convention version",
    response: NamingConvention,
  })
  createNamingConvention(@Body() body: NamingConventionInput): NamingConvention {
    return notImplemented({ body });
  }

  @RequirePermission("connections.view")
  @Endpoint.post("naming-conventions/:id/preview", {
    operationId: "previewNamingConvention",
    summary: "Parse a sample name with a convention",
    response: NamingPreview,
    status: HttpStatus.OK,
    params: ID_PARAM,
  })
  previewNamingConvention(@Param("id") id: string, @Body() body: NamingPreviewRequest): NamingPreview {
    return notImplemented({ id, body });
  }
}
