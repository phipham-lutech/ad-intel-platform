import { Body, Controller, HttpStatus, Param, Query, UseInterceptors } from "@nestjs/common";

import { AdjustMappingService } from "./adjust-mapping.service";
import { AdjustTokenSyncService } from "./adjust-token-sync.service";
import { CampaignMappingService } from "./campaign-mapping.service";
import {
  AdjustMapping,
  AdjustMappingInput,
  AdjustMappingList,
  AdjustTokenSync,
  CampaignAppAssignment,
  CampaignAppMapping,
  UnmappedCampaignPage,
} from "../../../openapi/contract/catalog.contract";
import { CursorQuery } from "../../../openapi/contract/common.dto";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { ClearsAnalyticsReads } from "../../analytics/analytics-read.module";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { AdjustMappingView } from "./adjust-mapping.service";
import type { AdjustTokenSyncView } from "./adjust-token-sync.service";
import type { CampaignAppView, UnmappedCampaignPageView } from "./campaign-mapping.service";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { AccessContext } from "../../iam/rbac/access-context";

@ContractTag("catalog")
@Controller()
export class MappingsController {
  constructor(
    private readonly adjust: AdjustMappingService,
    private readonly adjustSync: AdjustTokenSyncService,
    private readonly campaigns: CampaignMappingService,
  ) {}

  @RequirePermission("connections.view")
  @Endpoint.get("adjust-mappings", {
    operationId: "listAdjustMappings",
    summary: "App and OS to Adjust app token",
    response: AdjustMappingList,
  })
  listAdjust(@CurrentAccess() access: AccessContext): Promise<{ items: AdjustMappingView[] }> {
    return this.adjust.list(access.appScope);
  }

  @RequirePermission("connections.manage")
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.put("adjust-mappings/:app_id", {
    operationId: "updateAdjustMapping",
    summary: "Set the Adjust app token of an App",
    response: AdjustMapping,
    params: { app_id: { format: "uuid" } },
  })
  setAdjust(
    @Param("app_id") appId: string,
    @Body() body: AdjustMappingInput,
    @CurrentAccess() access: AccessContext,
  ): Promise<AdjustMappingView> {
    return this.adjust.set(appId, body, access.appScope);
  }

  @RequirePermission("connections.manage")
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.post("adjust-mappings/sync", {
    operationId: "syncAdjustMappings",
    summary: "Find the Adjust app token of every App without one, by Store ID and by Campaign ID",
    response: AdjustTokenSync,
    status: HttpStatus.OK,
  })
  syncAdjust(@CurrentAccess() access: AccessContext, @Audit() audit: AuditRecorder): Promise<AdjustTokenSyncView> {
    return this.adjustSync.sync(access.appScope, audit);
  }

  @RequirePermission("connections.view")
  @Endpoint.get("unmapped-campaigns", {
    operationId: "listUnmappedCampaigns",
    summary: "Campaigns without an App that had Delivery in the last 90 days, the most Spend first",
    response: UnmappedCampaignPage,
  })
  listUnmapped(@Query() query: CursorQuery, @CurrentAccess() access: AccessContext): Promise<UnmappedCampaignPageView> {
    return this.campaigns.listUnmapped(query, access.appScope);
  }

  @RequirePermission("connections.manage")
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.put("campaigns/:id/app", {
    operationId: "assignCampaignApp",
    summary: "Assign an App to an Unmapped Campaign",
    response: CampaignAppMapping,
    params: { id: { format: "uuid" } },
  })
  assignApp(
    @Param("id") id: string,
    @Body() body: CampaignAppAssignment,
    @CurrentAccess() access: AccessContext,
  ): Promise<CampaignAppView> {
    return this.campaigns.assign(id, body, access.appScope);
  }
}
