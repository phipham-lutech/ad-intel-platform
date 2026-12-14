import { Body, Controller, Param } from "@nestjs/common";

import { ApiKeysService } from "./api-keys.service";
import { ApiKeyCreate, ApiKeyCreated, ApiKeyList } from "../../../openapi/contract/access.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Audit } from "../audit/audit.context";
import { RequirePermission } from "../rbac/access.decorators";
import { CurrentAccess } from "../rbac/current-access";
import { RequireStepUp } from "../step-up/require-step-up";

import type { ApiKeyBody, ApiKeyCreatedBody } from "./api-keys.service";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";

@ContractTag("access")
@Controller()
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @RequirePermission("export_keys.manage")
  @Endpoint.get("api-keys", { operationId: "listApiKeys", summary: "Cost Export API keys", response: ApiKeyList })
  list(): Promise<ItemList<ApiKeyBody>> {
    return this.keys.list();
  }

  @RequirePermission("export_keys.manage")
  @RequireStepUp()
  @Endpoint.post("api-keys", {
    operationId: "createApiKey",
    summary: "Create an API key; the secret is returned once (step-up)",
    response: ApiKeyCreated,
  })
  create(
    @Body() body: ApiKeyCreate,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<ApiKeyCreatedBody> {
    return this.keys.create(body, access.userId, audit);
  }

  @RequirePermission("export_keys.manage")
  @RequireStepUp()
  @Endpoint.delete("api-keys/:id", {
    operationId: "revokeApiKey",
    summary: "Revoke an API key (step-up)",
    params: { id: { format: "uuid" } },
  })
  revoke(@Param("id") id: string, @Audit() audit: AuditRecorder): Promise<void> {
    return this.keys.revoke(id, audit);
  }
}
