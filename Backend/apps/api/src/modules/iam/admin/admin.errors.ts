import { HttpException, HttpStatus } from "@nestjs/common";

export const ADMIN_CODES = {
  selfLockout: "SELF_LOCKOUT",
  userNotFound: "USER_NOT_FOUND",
  roleNotFound: "ROLE_NOT_FOUND",
  emailTaken: "EMAIL_TAKEN",
  roleNameTaken: "ROLE_NAME_TAKEN",
} as const;

export type AdminCode = (typeof ADMIN_CODES)[keyof typeof ADMIN_CODES];

export class AdminError extends HttpException {
  constructor(code: AdminCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const adminErrors = {
  selfLockout: (): AdminError =>
    new AdminError(ADMIN_CODES.selfLockout, HttpStatus.CONFLICT, { permission: "users.manage" }),
  userNotFound: (): AdminError => new AdminError(ADMIN_CODES.userNotFound, HttpStatus.NOT_FOUND),
  roleNotFound: (): AdminError => new AdminError(ADMIN_CODES.roleNotFound, HttpStatus.NOT_FOUND),
  emailTaken: (): AdminError => new AdminError(ADMIN_CODES.emailTaken, HttpStatus.CONFLICT, { field: "email" }),
  roleNameTaken: (): AdminError => new AdminError(ADMIN_CODES.roleNameTaken, HttpStatus.CONFLICT, { field: "name" }),
};
