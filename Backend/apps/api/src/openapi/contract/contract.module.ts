import { Module } from "@nestjs/common";

import { CreativesContractController } from "./analytics.contract";
import { CatalogContractController } from "./catalog.contract";
import { InsightsContractController } from "./insights.contract";

@Module({
  controllers: [
    CatalogContractController,
    CreativesContractController,
    InsightsContractController,
  ],
})
export class ContractModule {}
