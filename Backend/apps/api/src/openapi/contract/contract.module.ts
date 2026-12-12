import { Module } from "@nestjs/common";

import { AccessContractController } from "./access.contract";
import { AnalyticsContractController, CreativesContractController } from "./analytics.contract";
import { AuthContractController } from "./auth.contract";
import { CatalogContractController } from "./catalog.contract";
import { InsightsContractController } from "./insights.contract";
import { DataHealthContractController, FormulaFxContractController } from "./operations.contract";

@Module({
  controllers: [
    AuthContractController,
    CatalogContractController,
    AnalyticsContractController,
    CreativesContractController,
    InsightsContractController,
    DataHealthContractController,
    FormulaFxContractController,
    AccessContractController,
  ],
})
export class ContractModule {}
