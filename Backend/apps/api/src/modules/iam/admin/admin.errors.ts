import { HttpException, HttpStatus } from "@nestjs/common";

import type { PermissionKey } from "@adintel/shared";

export const ADMIN_CODES = {
  selfLockout: "SELF_LOCKOUT",
  userNotFound: "USER_NOT_FOUND",
  roleNotFound: "ROLE_NOT_FOUND",
  emailTaken: "EMAIL_TAKEN",
  roleNameTaken: "ROLE_NAME_TAKEN",
  roleIsSystem: "ROLE_IS_SYSTEM",
  roleInUse: "ROLE_IN_USE",
  systemAdminRequired: "SYSTEM_ADMIN_REQUIRED",
  adminLevelRequired: "ADMIN_LEVEL_REQUIRED",
  lastSystemAdmin: "LAST_SYSTEM_ADMIN",
  permissionNotDelegable: "PERMISSION_NOT_DELEGABLE",
  appScopeNotDelegable: "APP_SCOPE_NOT_DELEGABLE",
  teamNotFound: "TEAM_NOT_FOUND",
  teamNameTaken: "TEAM_NAME_TAKEN",
  teamMemberTaken: "TEAM_MEMBER_TAKEN",
} as const;

export type AdminCode = (typeof ADMIN_CODES)[keyof typeof ADMIN_CODES];

export class AdminError extends HttpException {
  constructor(code: AdminCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const adminErrors = {
  selfLockout: (permission: PermissionKey): AdminError =>
    new AdminError(ADMIN_CODES.selfLockout, HttpStatus.CONFLICT, { permission }),
  userNotFound: (): AdminError => new AdminError(ADMIN_CODES.userNotFound, HttpStatus.NOT_FOUND),
  roleNotFound: (): AdminError => new AdminError(ADMIN_CODES.roleNotFound, HttpStatus.NOT_FOUND),
  emailTaken: (): AdminError => new AdminError(ADMIN_CODES.emailTaken, HttpStatus.CONFLICT, { field: "email" }),
  roleNameTaken: (): AdminError => new AdminError(ADMIN_CODES.roleNameTaken, HttpStatus.CONFLICT, { field: "name" }),
  roleIsSystem: (): AdminError => new AdminError(ADMIN_CODES.roleIsSystem, HttpStatus.CONFLICT),
  roleInUse: (userCount: number): AdminError =>
    new AdminError(ADMIN_CODES.roleInUse, HttpStatus.CONFLICT, { user_count: userCount }),
  systemAdminRequired: (): AdminError => new AdminError(ADMIN_CODES.systemAdminRequired, HttpStatus.FORBIDDEN),
  adminLevelRequired: (): AdminError => new AdminError(ADMIN_CODES.adminLevelRequired, HttpStatus.FORBIDDEN),
  lastSystemAdmin: (): AdminError => new AdminError(ADMIN_CODES.lastSystemAdmin, HttpStatus.CONFLICT),
  permissionNotDelegable: (permissions: readonly PermissionKey[]): AdminError =>
    new AdminError(ADMIN_CODES.permissionNotDelegable, HttpStatus.FORBIDDEN, { permissions: [...permissions] }),
  appScopeNotDelegable: (): AdminError => new AdminError(ADMIN_CODES.appScopeNotDelegable, HttpStatus.FORBIDDEN),
  teamNotFound: (): AdminError => new AdminError(ADMIN_CODES.teamNotFound, HttpStatus.NOT_FOUND),
  teamNameTaken: (): AdminError => new AdminError(ADMIN_CODES.teamNameTaken, HttpStatus.CONFLICT, { field: "name" }),
  teamMemberTaken: (userIds: readonly string[]): AdminError =>
    new AdminError(ADMIN_CODES.teamMemberTaken, HttpStatus.CONFLICT, { user_ids: [...userIds] }),
};
