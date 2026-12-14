import { Body, Controller } from "@nestjs/common";

import { SecuritySettingsService } from "./security-settings.service";
import { SecuritySettings } from "../../../openapi/contract/access.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Audit } from "../audit/audit.context";
import { RequirePermission } from "../rbac/access.decorators";
import { CurrentAccess } from "../rbac/current-access";
import { RequireStepUp } from "../step-up/require-step-up";

import type { SecuritySettingsBody } from "./admin.bodies";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";

@ContractTag("access")
@Controller()
export class SecuritySettingsController {
  constructor(private readonly settings: SecuritySettingsService) {}

  @RequirePermission("security.manage")
  @Endpoint.get("settings/security", {
    operationId: "getSecuritySettings",
    summary: "Security settings",
    response: SecuritySettings,
  })
  read(): Promise<SecuritySettingsBody> {
    return this.settings.read();
  }

  @RequirePermission("security.manage")
  @RequireStepUp()
  @Endpoint.put("settings/security", {
    operationId: "updateSecuritySettings",
    summary: "Update security settings (step-up)",
    response: SecuritySettings,
  })
  update(
    @Body() body: SecuritySettings,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<SecuritySettingsBody> {
    return this.settings.update(body, access.userId, audit);
  }
}
