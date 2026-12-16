import { Module } from "@nestjs/common";

import { InsightsContractController } from "./insights.contract";

@Module({
  controllers: [InsightsContractController],
})
export class ContractModule {}
