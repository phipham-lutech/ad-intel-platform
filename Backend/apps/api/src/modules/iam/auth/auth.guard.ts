import { createParamDecorator, Inject, Injectable } from "@nestjs/common";

import { authErrors } from "./auth.errors";
import { readSessionId } from "./cookies";
import { csrfTokensMatch, isStateChanging } from "./csrf";
import { headerValue } from "./http";
import { SESSION_STORE } from "./session/session-store";
import { CSRF_HEADER } from "../../../openapi/contract/endpoint";

import type { AuthContext, HttpRequest } from "./http";
import type { SessionStore } from "./session/session-store";
import type { CanActivate, ExecutionContext } from "@nestjs/common";

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(SESSION_STORE) private readonly sessions: SessionStore) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (request.auth) return true;
    const stateChanging = isStateChanging(request.method);
    const csrfHeader = headerValue(request, CSRF_HEADER);
    if (stateChanging && !csrfHeader) throw authErrors.csrf();

    const sessionId = readSessionId(request);
    if (sessionId === undefined) throw authErrors.unauthenticated();
    const record = await this.sessions.get(sessionId);
    if (record === null) throw authErrors.unauthenticated();
    if (stateChanging && !csrfTokensMatch(csrfHeader ?? "", record.csrfToken)) throw authErrors.csrf();

    request.auth = { sessionId, userId: record.userId, csrfToken: record.csrfToken };
    return true;
  }
}

export const CurrentAuth = createParamDecorator((_data: unknown, context: ExecutionContext): AuthContext => {
  const request = context.switchToHttp().getRequest<HttpRequest>();
  if (!request.auth) throw authErrors.unauthenticated();
  return request.auth;
});
