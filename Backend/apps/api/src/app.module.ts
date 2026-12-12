import { Module } from "@nestjs/common";

import { HealthController } from "./health.controller";
import { AuthModule } from "./modules/iam/auth/auth.module";
import { ContractModule } from "./openapi/contract/contract.module";

@Module({ imports: [AuthModule, ContractModule], controllers: [HealthController] })
export class AppModule {}
