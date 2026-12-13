import { Module } from "@nestjs/common";

import { HealthController } from "./health.controller";
import { AuditModule } from "./modules/iam/audit/audit.module";
import { AuthModule } from "./modules/iam/auth/auth.module";
import { ContractModule } from "./openapi/contract/contract.module";

@Module({ imports: [AuthModule, AuditModule, ContractModule], controllers: [HealthController] })
export class AppModule {}
