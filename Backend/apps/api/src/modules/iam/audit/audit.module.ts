import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";

import { AuditController } from "./audit.controller";
import { AuditViewGuard } from "./audit.guard";
import { AuditInterceptor } from "./audit.interceptor";
import { AuditService } from "./audit.service";
import { AUDIT_REPOSITORY } from "./audit.types";
import { PgAuditRepository } from "./pg-audit-repository";
import { AuthModule, PG_POOL } from "../auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [AuditController],
  providers: [
    AuditService,
    AuditViewGuard,
    { provide: AUDIT_REPOSITORY, useFactory: (pool: Pool) => new PgAuditRepository(pool), inject: [PG_POOL] },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
  exports: [AUDIT_REPOSITORY],
})
export class AuditModule {}
