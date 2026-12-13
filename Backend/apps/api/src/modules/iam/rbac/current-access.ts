import { createParamDecorator } from "@nestjs/common";

import { authErrors } from "../auth/auth.errors";

import type { AccessContext } from "./access-context";
import type { HttpRequest } from "../auth/http";
import type { ExecutionContext } from "@nestjs/common";

export interface AccessRequest extends HttpRequest {
  access?: AccessContext;
}

// The access context of the signed-in user, set by the global guard. Repositories that read App data take
// access.appScope, so the filter always comes from the request and never from a client parameter.
export const CurrentAccess = createParamDecorator((_data: unknown, context: ExecutionContext): AccessContext => {
  const request = context.switchToHttp().getRequest<AccessRequest>();
  if (!request.access) throw authErrors.unauthenticated();
  return request.access;
});
