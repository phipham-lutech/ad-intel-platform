import { Body, Controller, Param, Query } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import { AppScope } from "./auth.contract";
import { CursorQuery, cursorPage, dateTimeProperty, itemList, UUID_EXAMPLE, uuidProperty } from "./common.dto";
import { ContractTag, Endpoint, notImplemented } from "./endpoint";
import { RequirePermission } from "../../modules/iam/rbac/access.decorators";

import type { CursorPage, ItemList } from "./common.dto";

const USER_STATUS_VALUES = ["active", "disabled", "locked"] as const;
const ID_PARAM = { id: { format: "uuid" as const } };

export class User {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, format: "email", example: "analyst@lutech.vn" })
  email!: string;

  @ApiProperty({ type: String, example: "Minh Anh" })
  display_name!: string;

  @ApiProperty({ enum: USER_STATUS_VALUES, enumName: "UserStatus", example: "active" })
  status!: (typeof USER_STATUS_VALUES)[number];

  @ApiProperty({ type: String, format: "uuid", isArray: true, example: [UUID_EXAMPLE] })
  role_ids!: string[];

  @ApiProperty({ type: Boolean, example: true })
  two_factor_enabled!: boolean;

  @ApiProperty({ type: () => AppScope })
  app_scope!: AppScope;

  @dateTimeProperty(undefined, true)
  last_login_at!: string | null;
}

export const UserPage = cursorPage(User, "UserPage");

export class UserListQuery extends CursorQuery {
  @ApiPropertyOptional({ type: String, description: "Search by email or name" })
  q?: string;
}

export class UserCreate {
  @ApiProperty({ type: String, format: "email", example: "analyst@lutech.vn" })
  email!: string;

  @ApiProperty({ type: String, example: "Minh Anh" })
  display_name!: string;

  @ApiProperty({ type: String, format: "uuid", isArray: true, example: [UUID_EXAMPLE] })
  role_ids!: string[];

  @ApiProperty({ type: String, format: "password", minLength: 12, example: "a temporary password", writeOnly: true })
  initial_password!: string;
}

export class UserUpdate {
  @ApiPropertyOptional({ type: String, example: "Minh Anh" })
  display_name?: string;

  @ApiPropertyOptional({ enum: USER_STATUS_VALUES, enumName: "UserStatus" })
  status?: (typeof USER_STATUS_VALUES)[number];

  @ApiPropertyOptional({ type: String, format: "uuid", isArray: true })
  role_ids?: string[];
}

export class Role {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "analyst" })
  name!: string;

  @ApiProperty({ type: Boolean, example: false })
  require_2fa!: boolean;

  @ApiProperty({ type: String, isArray: true, example: ["overview.view", "campaigns.view"] })
  permissions!: string[];

  @ApiProperty({ type: Number, example: 4 })
  user_count!: number;
}

export const RoleList = itemList(Role, "RoleList");

export class RoleInput {
  @ApiProperty({ type: String, example: "analyst" })
  name!: string;

  @ApiProperty({ type: Boolean, example: false })
  require_2fa!: boolean;

  @ApiProperty({ type: String, isArray: true, example: ["overview.view", "campaigns.view"] })
  permissions!: string[];
}

export class PermissionEntry {
  @ApiProperty({ type: String, pattern: "^[a-z_]+\\.[a-z_]+$", example: "campaigns.view" })
  key!: string;

  @ApiProperty({ type: String, example: "campaigns" })
  feature!: string;

  @ApiProperty({ type: String, example: "view" })
  action!: string;

  @ApiProperty({ type: Boolean, example: false, description: "Changing it requires step-up" })
  sensitive!: boolean;
}

export const PermissionList = itemList(PermissionEntry, "PermissionList");

export class PermissionOverrides {
  @ApiProperty({ type: String, isArray: true, example: ["insights.review"] })
  grant!: string[];

  @ApiProperty({ type: String, isArray: true, example: ["creatives.merge_split"] })
  revoke!: string[];
}

export class UserOverrides extends PermissionOverrides {
  @uuidProperty()
  user_id!: string;

  @ApiProperty({ type: String, isArray: true, example: ["overview.view", "insights.review"] })
  effective_permissions!: string[];
}

export class UserAppScope extends AppScope {
  @uuidProperty()
  user_id!: string;
}

export class SecuritySettings {
  @ApiProperty({ type: Boolean, example: false })
  require_2fa_all!: boolean;

  @ApiProperty({ type: Number, example: 720, description: "Idle session timeout in minutes" })
  session_idle_minutes!: number;

  @ApiProperty({ type: Number, example: 5 })
  lockout_attempts!: number;

  @ApiProperty({ type: Number, example: 15 })
  lockout_minutes!: number;
}

export class AuditEntry {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: UUID_EXAMPLE })
  actor_id!: string | null;

  @ApiProperty({ type: String, nullable: true, example: "admin@lutech.vn" })
  actor_email!: string | null;

  @ApiProperty({ type: String, example: "users.manage" })
  permission!: string;

  @ApiProperty({ type: String, example: "PUT /api/v1/users/{id}/overrides" })
  action!: string;

  @ApiProperty({ type: String, nullable: true, example: UUID_EXAMPLE })
  target_id!: string | null;

  @ApiProperty({ type: "object", additionalProperties: true, nullable: true, example: { grant: [] } })
  before!: Record<string, unknown> | null;

  @ApiProperty({ type: "object", additionalProperties: true, nullable: true, example: { grant: ["insights.review"] } })
  after!: Record<string, unknown> | null;

  @dateTimeProperty()
  created_at!: string;
}

export const AuditLogPage = cursorPage(AuditEntry, "AuditLogPage");

export class AuditQuery extends CursorQuery {
  @ApiPropertyOptional({ type: String, format: "uuid" })
  actor_id?: string;

  @ApiPropertyOptional({ type: String, example: "users" })
  feature?: string;

  @ApiPropertyOptional({ type: String, format: "date-time" })
  from?: string;

  @ApiPropertyOptional({ type: String, format: "date-time" })
  to?: string;
}

export class ApiKey {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "Finance cost sync" })
  name!: string;

  @ApiProperty({ type: String, example: "aik_7f3a" })
  prefix!: string;

  @ApiProperty({ type: String, isArray: true, example: ["export_cost"] })
  scopes!: string[];

  @dateTimeProperty(undefined, true)
  last_used_at!: string | null;

  @dateTimeProperty(undefined, true)
  revoked_at!: string | null;

  @dateTimeProperty()
  created_at!: string;
}

export const ApiKeyList = itemList(ApiKey, "ApiKeyList");

export class ApiKeyCreate {
  @ApiProperty({ type: String, example: "Finance cost sync" })
  name!: string;

  @ApiProperty({ enum: ["export_cost"], enumName: "ApiKeyScope", isArray: true, example: ["export_cost"] })
  scopes!: "export_cost"[];
}

export class ApiKeyCreated extends ApiKey {
  @ApiProperty({ type: String, example: "aik_7f3a.9d2c4b1e8f7a6b5c", description: "Shown only once" })
  secret!: string;
}

@ContractTag("access")
@Controller()
export class AccessContractController {
  @RequirePermission("users.view")
  @Endpoint.get("users", { operationId: "listUsers", summary: "Users", response: UserPage })
  listUsers(@Query() query: UserListQuery): CursorPage<User> {
    return notImplemented({ query });
  }

  @RequirePermission("users.manage")
  @Endpoint.post("users", { operationId: "createUser", summary: "Create a User (step-up)", response: User })
  createUser(@Body() body: UserCreate): User {
    return notImplemented({ body });
  }

  @RequirePermission("users.manage")
  @Endpoint.patch("users/:id", {
    operationId: "updateUser",
    summary: "Update a User (step-up)",
    response: User,
    params: ID_PARAM,
  })
  updateUser(@Param("id") id: string, @Body() body: UserUpdate): User {
    return notImplemented({ id, body });
  }

  @RequirePermission("users.view")
  @Endpoint.get("users/:id/overrides", {
    operationId: "getUserOverrides",
    summary: "Current Permission grants and revokes of a User",
    response: UserOverrides,
    params: ID_PARAM,
  })
  getOverrides(@Param("id") id: string): UserOverrides {
    return notImplemented({ id });
  }

  @RequirePermission("users.manage")
  @Endpoint.put("users/:id/overrides", {
    operationId: "updateUserOverrides",
    summary: "Grant or revoke Permissions per User (step-up)",
    response: UserOverrides,
    params: ID_PARAM,
  })
  updateOverrides(@Param("id") id: string, @Body() body: PermissionOverrides): UserOverrides {
    return notImplemented({ id, body });
  }

  @RequirePermission("users.manage")
  @Endpoint.put("users/:id/app-scope", {
    operationId: "updateUserAppScope",
    summary: "Set the App Scope of a User (step-up)",
    response: UserAppScope,
    params: ID_PARAM,
  })
  updateAppScope(@Param("id") id: string, @Body() body: AppScope): UserAppScope {
    return notImplemented({ id, body });
  }

  @RequirePermission("users.view")
  @Endpoint.get("roles", { operationId: "listRoles", summary: "Roles", response: RoleList })
  listRoles(): ItemList<Role> {
    return notImplemented();
  }

  @RequirePermission("users.manage")
  @Endpoint.post("roles", { operationId: "createRole", summary: "Create a Role (step-up)", response: Role })
  createRole(@Body() body: RoleInput): Role {
    return notImplemented({ body });
  }

  @RequirePermission("users.manage")
  @Endpoint.put("roles/:id", {
    operationId: "updateRole",
    summary: "Update a Role (step-up)",
    response: Role,
    params: ID_PARAM,
  })
  updateRole(@Param("id") id: string, @Body() body: RoleInput): Role {
    return notImplemented({ id, body });
  }

  @RequirePermission("security.manage")
  @Endpoint.get("settings/security", {
    operationId: "getSecuritySettings",
    summary: "Security settings",
    response: SecuritySettings,
  })
  getSecuritySettings(): SecuritySettings {
    return notImplemented();
  }

  @RequirePermission("security.manage")
  @Endpoint.put("settings/security", {
    operationId: "updateSecuritySettings",
    summary: "Update security settings (step-up)",
    response: SecuritySettings,
  })
  updateSecuritySettings(@Body() body: SecuritySettings): SecuritySettings {
    return notImplemented({ body });
  }

  @RequirePermission("export_keys.manage")
  @Endpoint.get("api-keys", { operationId: "listApiKeys", summary: "Cost Export API keys", response: ApiKeyList })
  listApiKeys(): ItemList<ApiKey> {
    return notImplemented();
  }

  @RequirePermission("export_keys.manage")
  @Endpoint.post("api-keys", {
    operationId: "createApiKey",
    summary: "Create an API key; the secret is returned once (step-up)",
    response: ApiKeyCreated,
  })
  createApiKey(@Body() body: ApiKeyCreate): ApiKeyCreated {
    return notImplemented({ body });
  }

  @RequirePermission("export_keys.manage")
  @Endpoint.delete("api-keys/:id", {
    operationId: "revokeApiKey",
    summary: "Revoke an API key (step-up)",
    params: ID_PARAM,
  })
  revokeApiKey(@Param("id") id: string): void {
    notImplemented({ id });
  }
}
