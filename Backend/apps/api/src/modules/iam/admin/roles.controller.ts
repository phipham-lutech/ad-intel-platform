import { Body, Controller, Param } from "@nestjs/common";

import { RolesService } from "./roles.service";
import { Role, RoleInput, RoleList } from "../../../openapi/contract/access.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Audit } from "../audit/audit.context";
import { RequirePermission } from "../rbac/access.decorators";
import { CurrentAccess } from "../rbac/current-access";
import { RequireStepUp } from "../step-up/require-step-up";

import type { RoleBody } from "./admin.bodies";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";

@ContractTag("access")
@Controller()
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @RequirePermission("users.view")
  @Endpoint.get("roles", { operationId: "listRoles", summary: "Roles", response: RoleList })
  list(): Promise<ItemList<RoleBody>> {
    return this.roles.list();
  }

  @RequirePermission("users.manage")
  @RequireStepUp()
  @Endpoint.post("roles", { operationId: "createRole", summary: "Create a Role (step-up)", response: Role })
  create(@Body() body: RoleInput, @Audit() audit: AuditRecorder): Promise<RoleBody> {
    return this.roles.create(body, audit);
  }

  @RequirePermission("users.manage")
  @RequireStepUp()
  @Endpoint.put("roles/:id", {
    operationId: "updateRole",
    summary: "Update a Role (step-up)",
    response: Role,
    params: { id: { format: "uuid" } },
  })
  update(
    @Param("id") id: string,
    @Body() body: RoleInput,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<RoleBody> {
    return this.roles.update(id, body, access.userId, audit);
  }
}
