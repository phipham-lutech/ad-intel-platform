import { Body, Controller, Param } from "@nestjs/common";

import { AdjustMappingService } from "./adjust-mapping.service";
import { CampaignMappingService } from "./campaign-mapping.service";
import {
  AdjustMapping,
  AdjustMappingInput,
  AdjustMappingList,
  CampaignAppAssignment,
  CampaignAppMapping,
} from "../../../openapi/contract/catalog.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { AdjustMappingView } from "./adjust-mapping.service";
import type { CampaignAppView } from "./campaign-mapping.service";
import type { AccessContext } from "../../iam/rbac/access-context";

@ContractTag("catalog")
@Controller()
export class MappingsController {
  constructor(
    private readonly adjust: AdjustMappingService,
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
