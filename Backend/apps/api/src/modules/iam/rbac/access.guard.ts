import { Inject, Injectable, Logger } from "@nestjs/common";

import { readRouteAccess } from "./access.decorators";
import { AccessService } from "./access.service";
import { PermissionDeniedError } from "./rbac.errors";
import { authErrors } from "../auth/auth.errors";
import { SessionGuard } from "../auth/auth.guard";
import { SESSION_STORE } from "../auth/session/session-store";

import type { AccessRequest } from "./current-access";
import type { SessionStore } from "../auth/session/session-store";
import type { CanActivate, ExecutionContext } from "@nestjs/common";

// Registered once for the whole API. Deny by default: a route that declares no access rule never reaches its handler.
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(
    private readonly session: SessionGuard,
    private readonly access: AccessService,
    @Inject(SESSION_STORE) private readonly sessions: SessionStore,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const declared = readRouteAccess(context.getHandler(), context.getClass());
    if (declared === undefined) {
      this.logger.error(`route ${context.getClass().name}.${context.getHandler().name} declares no access rule`);
      throw new PermissionDeniedError([]);
    }
    if (declared.kind === "public") return true;

    await this.session.canActivate(context);
    const request = context.switchToHttp().getRequest<AccessRequest>();
    if (!request.auth) throw authErrors.unauthenticated();
    const access = await this.access.accessFor(request.auth.userId);
    if (access === null) {
      await this.sessions.destroy(request.auth.sessionId);
      throw authErrors.unauthenticated();
    }
    request.access = access;

    if (declared.kind === "permission" && !access.canAny(declared.anyOf))
      throw new PermissionDeniedError(declared.anyOf);
    return true;
  }
}
