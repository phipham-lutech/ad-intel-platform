import { Module } from "@nestjs/common";

import { HealthController } from "./health.controller";
import { ConnectionsModule } from "./modules/connections/connections.module";
import { AuditModule } from "./modules/iam/audit/audit.module";
import { AuthModule } from "./modules/iam/auth/auth.module";
import { RbacModule } from "./modules/iam/rbac/rbac.module";
import { ContractModule } from "./openapi/contract/contract.module";

@Module({
  imports: [AuthModule, RbacModule, AuditModule, ConnectionsModule, ContractModule],
  controllers: [HealthController],
})
export class AppModule {}
