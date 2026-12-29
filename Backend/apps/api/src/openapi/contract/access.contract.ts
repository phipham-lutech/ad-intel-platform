import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import { AppScope, roleLevelProperty } from "./auth.contract";
import { CursorQuery, cursorPage, dateTimeProperty, itemList, UUID_EXAMPLE, uuidProperty } from "./common.dto";

import type { RoleLevel } from "@adintel/shared";

const USER_STATUS_VALUES = ["active", "disabled", "locked"] as const;
const USER_STATUS_INPUT_VALUES = ["active", "disabled"] as const;

export class TeamRef {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "Puzzle" })
  name!: string;
}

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

  @roleLevelProperty()
  role_level!: RoleLevel;

  @ApiProperty({ type: () => TeamRef, isArray: true, description: "Teams that a Leader leads or a member is in" })
  teams!: TeamRef[];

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

export class PermissionOverrides {
  @ApiProperty({ type: String, isArray: true, example: ["insights.review"] })
  grant!: string[];

  @ApiProperty({ type: String, isArray: true, example: ["creatives.merge_split"] })
  revoke!: string[];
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

  @ApiPropertyOptional({ type: () => PermissionOverrides, description: "Permission Overrides on top of the Role" })
  overrides?: PermissionOverrides;
}

export class UserUpdate {
  @ApiPropertyOptional({ type: String, example: "Minh Anh" })
  display_name?: string;

  @ApiPropertyOptional({
    enum: USER_STATUS_INPUT_VALUES,
    enumName: "UserStatusInput",
    description: "active also clears a temporary login lock",
  })
  status?: (typeof USER_STATUS_INPUT_VALUES)[number];

  @ApiPropertyOptional({ type: String, format: "uuid", isArray: true })
  role_ids?: string[];
}

export class Role {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "analyst" })
  name!: string;

  @roleLevelProperty()
  level!: RoleLevel;

  @ApiProperty({ type: Boolean, example: false })
  require_2fa!: boolean;

  @ApiProperty({ type: String, isArray: true, example: ["overview.view", "campaigns.view"] })
  permissions!: string[];

  @ApiProperty({ type: Number, example: 4 })
  user_count!: number;

  @ApiProperty({ type: Boolean, example: false, description: "A system Role cannot be deleted" })
  is_system!: boolean;
}

export const RoleList = itemList(Role, "RoleList");

export class RoleInput {
  @ApiProperty({ type: String, example: "analyst" })
  name!: string;

  @roleLevelProperty()
  level!: RoleLevel;

  @ApiProperty({ type: Boolean, example: false })
  require_2fa!: boolean;

  @ApiProperty({ type: String, isArray: true, example: ["overview.view", "campaigns.view"] })
  permissions!: string[];
}

export class TeamPerson {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, format: "email", example: "analyst@lutech.vn" })
  email!: string;

  @ApiProperty({ type: String, example: "Minh Anh" })
  display_name!: string;
}

export class Team extends TeamRef {
  @ApiProperty({ type: () => TeamPerson, isArray: true })
  leaders!: TeamPerson[];

  @ApiProperty({ type: () => TeamPerson, isArray: true })
  members!: TeamPerson[];
}

export const TeamList = itemList(Team, "TeamList");

export class TeamInput {
  @ApiProperty({ type: String, example: "Puzzle" })
  name!: string;

  @ApiProperty({
    type: String,
    format: "uuid",
    isArray: true,
    example: [UUID_EXAMPLE],
    description: "Users whose Role has the leader level",
  })
  leader_ids!: string[];

  @ApiProperty({
    type: String,
    format: "uuid",
    isArray: true,
    example: [],
    description: "Users whose Role has the member level and who are in no other Team",
  })
  member_ids!: string[];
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

  @ApiProperty({ type: String, example: "users.update" })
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
