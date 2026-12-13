import { createParamDecorator } from "@nestjs/common";

import type { HttpRequest } from "../auth/http";
import type { ExecutionContext } from "@nestjs/common";

export interface AuditDetails {
  entityType?: string;
  entityId?: string;
  permission?: string;
  before?: unknown;
  after?: unknown;
}

export interface AuditRequest extends HttpRequest {
  url: string;
  ip?: string;
  id?: string;
  params?: unknown;
  body?: unknown;
  routeOptions?: { url?: string | undefined };
  auditDetails?: AuditDetails;
}

export type AuditRecorder = (details: AuditDetails) => void;

export function setAuditDetails(request: AuditRequest, details: AuditDetails): void {
  request.auditDetails = { ...request.auditDetails, ...details };
}

// A handler asks for this to describe what it changed; the interceptor writes the row once the handler succeeds.
export const Audit = createParamDecorator((_data: unknown, context: ExecutionContext): AuditRecorder => {
  const request = context.switchToHttp().getRequest<AuditRequest>();
  return (details) => {
    setAuditDetails(request, details);
  };
});
