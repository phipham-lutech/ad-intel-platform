import { Body, Controller, Param, Query } from "@nestjs/common";

import { UsersService } from "./users.service";
import {
  PermissionOverrides,
  User,
  UserAppScope,
  UserCreate,
  UserListQuery,
  UserOverrides,
  UserPage,
  UserUpdate,
} from "../../../openapi/contract/access.contract";
import { AppScope } from "../../../openapi/contract/auth.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Audit } from "../audit/audit.context";
import { RequirePermission } from "../rbac/access.decorators";
import { CurrentAccess } from "../rbac/current-access";
import { RequireStepUp } from "../step-up/require-step-up";

import type { UserAppScopeBody, UserBody, UserOverridesBody } from "./admin.bodies";
import type { CursorPage } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("access")
@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @RequirePermission("users.view")
  @Endpoint.get("users", { operationId: "listUsers", summary: "Users", response: UserPage })
  list(@Query() query: UserListQuery, @CurrentAccess() access: AccessContext): Promise<CursorPage<UserBody>> {
    return this.users.list(query, access);
  }

  @RequirePermission("users.create")
  @RequireStepUp()
  @Endpoint.post("users", { operationId: "createUser", summary: "Create a User (step-up)", response: User })
  create(
    @Body() body: UserCreate,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<UserBody> {
    return this.users.create(body, access, audit);
  }

  @RequirePermission("users.update")
  @RequireStepUp()
  @Endpoint.patch("users/:id", {
    operationId: "updateUser",
    summary: "Update a User (step-up)",
    response: User,
    params: ID_PARAM,
  })
  update(
    @Param("id") id: string,
    @Body() body: UserUpdate,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<UserBody> {
    return this.users.update(id, body, access, audit);
  }

  @RequirePermission("users.delete")
  @RequireStepUp()
  @Endpoint.delete("users/:id", {
    operationId: "deleteUser",
    summary: "Delete a User and free the email (step-up)",
    params: ID_PARAM,
  })
  remove(
    @Param("id") id: string,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    return this.users.remove(id, access, audit);
  }

  @RequirePermission("users.view")
  @Endpoint.get("users/:id/overrides", {
    operationId: "getUserOverrides",
    summary: "Current Permission grants and revokes of a User",
    response: UserOverrides,
    params: ID_PARAM,
  })
  overrides(@Param("id") id: string, @CurrentAccess() access: AccessContext): Promise<UserOverridesBody> {
    return this.users.overrides(id, access);
  }

  @RequirePermission("users.update")
  @RequireStepUp()
  @Endpoint.put("users/:id/overrides", {
    operationId: "updateUserOverrides",
    summary: "Grant or revoke Permissions per User (step-up)",
    response: UserOverrides,
    params: ID_PARAM,
  })
  updateOverrides(
    @Param("id") id: string,
    @Body() body: PermissionOverrides,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<UserOverridesBody> {
    return this.users.updateOverrides(id, body, access, audit);
  }

  @RequirePermission("users.update")
  @RequireStepUp()
  @Endpoint.put("users/:id/app-scope", {
    operationId: "updateUserAppScope",
    summary: "Set the App Scope of a User (step-up)",
    response: UserAppScope,
    params: ID_PARAM,
  })
  updateAppScope(
    @Param("id") id: string,
    @Body() body: AppScope,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<UserAppScopeBody> {
    return this.users.updateAppScope(id, body, access, audit);
  }
}
