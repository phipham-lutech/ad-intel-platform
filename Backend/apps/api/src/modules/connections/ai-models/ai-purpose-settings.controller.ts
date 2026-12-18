import { Body, Controller } from "@nestjs/common";

import { AiPurposeSettingsService } from "./ai-purpose-settings.service";
import { AiPurposeSettings, AiPurposeSettingsInput } from "../../../openapi/contract/ai-settings.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { AiPurposeSettingsView } from "./ai-purpose-settings.service";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { AccessContext } from "../../iam/rbac/access-context";

@ContractTag("catalog")
@Controller()
export class AiPurposeSettingsController {
  constructor(private readonly settings: AiPurposeSettingsService) {}

  @RequirePermission("connections.view")
  @Endpoint.get("ai-purpose-settings", {
    operationId: "getAiPurposeSettings",
    summary: "Model, effort and fallback per AI purpose, with the known models",
    response: AiPurposeSettings,
  })
  read(): Promise<AiPurposeSettingsView> {
    return this.settings.read();
  }

  @RequirePermission("connections.manage")
  @Endpoint.put("ai-purpose-settings", {
    operationId: "updateAiPurposeSettings",
    summary: "Set or reset the model of the listed AI purposes",
    response: AiPurposeSettings,
  })
  update(
    @Body() body: AiPurposeSettingsInput,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<AiPurposeSettingsView> {
    return this.settings.update(body, access.userId, audit);
  }
}
