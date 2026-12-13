import { Controller, Query, UseGuards } from "@nestjs/common";

import { AuditViewGuard } from "./audit.guard";
import { AuditService } from "./audit.service";
import { AuditLogPage, AuditQuery } from "../../../openapi/contract/access.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { SessionGuard } from "../auth/auth.guard";

import type { AuditPageBody } from "./audit.service";

@ContractTag("access")
@Controller()
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @UseGuards(SessionGuard, AuditViewGuard)
  @Endpoint.get("audit", { operationId: "listAuditLog", summary: "Audit log", response: AuditLogPage })
  list(@Query() query: AuditQuery): Promise<AuditPageBody> {
    return this.audit.list(query);
  }
}
