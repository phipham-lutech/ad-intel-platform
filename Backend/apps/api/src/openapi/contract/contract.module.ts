import { Module } from "@nestjs/common";

import { CreativesContractController } from "./analytics.contract";
import { InsightsContractController } from "./insights.contract";

@Module({
  controllers: [CreativesContractController, InsightsContractController],
})
export class ContractModule {}
