import { Module } from "@nestjs/common";

import { HealthController } from "./health.controller";
import { ConnectionsModule } from "./modules/connections/connections.module";
import { AttributesModule } from "./modules/creatives/attributes/attributes.module";
import { AdminModule } from "./modules/iam/admin/admin.module";
import { ApiKeysModule } from "./modules/iam/api-keys/api-keys.module";
import { AuditModule } from "./modules/iam/audit/audit.module";
import { AuthModule } from "./modules/iam/auth/auth.module";
import { RbacModule } from "./modules/iam/rbac/rbac.module";
import { ContractModule } from "./openapi/contract/contract.module";

@Module({
  imports: [
    AuthModule,
    RbacModule,
    AuditModule,
    AdminModule,
    ApiKeysModule,
    ConnectionsModule,
    AttributesModule,
    ContractModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
