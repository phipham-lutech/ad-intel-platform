import { Module } from "@nestjs/common";

import { HealthController } from "./health.controller";
import { ContractModule } from "./openapi/contract/contract.module";

@Module({ imports: [ContractModule], controllers: [HealthController] })
export class AppModule {}
