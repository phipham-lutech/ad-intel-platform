import { Inject, Injectable, Logger } from "@nestjs/common";
import { mergeMap } from "rxjs";

import { redactSecrets } from "./audit.redact";
import { AUDIT_REPOSITORY } from "./audit.types";
import { API_PREFIX } from "../../../openapi/api-prefix";
import { isStateChanging } from "../auth/csrf";

import type { AuditRequest } from "./audit.context";
import type { AuditRepository, AuditWrite } from "./audit.types";
import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import type { Observable } from "rxjs";

const UNKNOWN_FEATURE = "unknown";
const SKIPPED_SEGMENTS = new Set(["settings"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  const redacted = redactSecrets(value);
  return isPlainObject(redacted) ? redacted : null;
}

function routePattern(request: AuditRequest): string {
  const pattern = request.routeOptions?.url ?? request.url.split("?")[0] ?? request.url;
  return pattern.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function featureOf(pattern: string): string {
  const path = pattern.startsWith(API_PREFIX) ? pattern.slice(API_PREFIX.length) : pattern;
  const segment = path.split("/").find((part) => part !== "" && !SKIPPED_SEGMENTS.has(part));
  return segment ?? UNKNOWN_FEATURE;
}

function entityIdOf(request: AuditRequest): string | null {
  if (request.auditDetails?.entityId !== undefined) return request.auditDetails.entityId;
  const params = request.params;
  if (isPlainObject(params) && typeof params.id === "string") return params.id;
  return null;
}

function toWrite(request: AuditRequest): AuditWrite {
  const details = request.auditDetails;
  const pattern = routePattern(request);
  return {
    actorUserId: request.auth?.userId ?? null,
    actorLabel: null,
    action: `${request.method.toUpperCase()} ${pattern}`,
    entityType: details?.entityType ?? featureOf(pattern),
    entityId: entityIdOf(request),
    permission: details?.permission ?? null,
    before: asRecord(details?.before ?? null),
    after: asRecord(details !== undefined && "after" in details ? details.after : request.body),
    ip: request.ip ?? null,
    requestId: request.id ?? null,
  };
}

// Records every successful write request (POST, PUT, PATCH, DELETE). Reads are never recorded. A request with neither
// a signed-in actor nor handler-supplied details (login, for example) is not a data change and is skipped.
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(@Inject(AUDIT_REPOSITORY) private readonly repository: AuditRepository) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const request = context.switchToHttp().getRequest<AuditRequest>();
    if (!isStateChanging(request.method)) return next.handle();
    return next.handle().pipe(
      mergeMap(async (value: unknown) => {
        await this.record(request);
        return value;
      }),
    );
  }

  private async record(request: AuditRequest): Promise<void> {
    if (request.auth === undefined && request.auditDetails === undefined) return;
    try {
      await this.repository.append(toWrite(request));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`audit write failed for ${request.method} ${routePattern(request)}: ${message}`);
    }
  }
}
