import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";

import { authErrors } from "../auth/auth.errors";
import { USER_REPOSITORY } from "../auth/users/user-repository";

import type { HttpRequest } from "../auth/http";
import type { UserRepository } from "../auth/users/user-repository";
import type { CanActivate, ExecutionContext } from "@nestjs/common";

export const AUDIT_VIEW_PERMISSION = "audit.view";

// Runs after SessionGuard. Checks the effective permissions of the signed-in user for the audit log.
@Injectable()
export class AuditViewGuard implements CanActivate {
  constructor(@Inject(USER_REPOSITORY) private readonly users: UserRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (!request.auth) throw authErrors.unauthenticated();
    const profile = await this.users.loadProfile(request.auth.userId);
    if (!profile) throw authErrors.unauthenticated();
    if (!profile.permissions.includes(AUDIT_VIEW_PERMISSION)) {
      throw new HttpException(
        { code: "PERMISSION_DENIED", params: { permission: AUDIT_VIEW_PERMISSION } },
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}
