import { Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";

import { ALLOW_PENDING_TWO_FACTOR } from "./allow-pending-two-factor";
import { TWO_FACTOR_REPOSITORY } from "./two-factor.repository";
import { authErrors } from "../auth/auth.errors";
import { readSessionId } from "../auth/cookies";
import { SESSION_STORE } from "../auth/session/session-store";

import type { TwoFactorRepository } from "./two-factor.repository";
import type { HttpRequest } from "../auth/http";
import type { SessionStore } from "../auth/session/session-store";
import type { CanActivate, ExecutionContext } from "@nestjs/common";

// Global guard: a signed-in user who must use 2FA (role flag or system flag) but has not enabled it can only
// reach routes marked with @AllowPendingTwoFactor. Anonymous and unknown sessions fall through to the route's own 401.
@Injectable()
export class TwoFactorEnforcementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(SESSION_STORE) private readonly sessions: SessionStore,
    @Inject(TWO_FACTOR_REPOSITORY) private readonly repository: TwoFactorRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowed = this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_PENDING_TWO_FACTOR, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed === true) return true;
    const sessionId = readSessionId(context.switchToHttp().getRequest<HttpRequest>());
    if (sessionId === undefined) return true;
    const record = await this.sessions.get(sessionId);
    if (record === null) return true;
    const status = await this.repository.getStatus(record.userId);
    if (status?.required === true && !status.enabled) throw authErrors.twoFactorEnrolmentRequired();
    return true;
  }
}
