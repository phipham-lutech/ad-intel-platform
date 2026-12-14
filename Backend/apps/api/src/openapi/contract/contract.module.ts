import { Module } from "@nestjs/common";

import { CreativesContractController } from "./analytics.contract";
import { CatalogContractController } from "./catalog.contract";
import { InsightsContractController } from "./insights.contract";
import { DataHealthContractController, FormulaFxContractController } from "./operations.contract";

@Module({
  controllers: [
    CatalogContractController,
    CreativesContractController,
    InsightsContractController,
    DataHealthContractController,
    FormulaFxContractController,
  ],
})
export class ContractModule {}
