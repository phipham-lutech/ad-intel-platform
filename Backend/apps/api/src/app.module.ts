import { Module } from "@nestjs/common";

import { HealthController } from "./health.controller";
import { RecommendationsModule } from "./modules/ai/recommendations/recommendations.module";
import { AnalyticsModule } from "./modules/analytics/analytics.module";
import { ConnectionsModule } from "./modules/connections/connections.module";
import { AttributesModule } from "./modules/creatives/attributes/attributes.module";
import { CreativeIdentityModule } from "./modules/creatives/identity/identity.module";
import { DataHealthModule } from "./modules/data-health/data-health.module";
import { FormulasModule } from "./modules/formulas/formulas.module";
import { FxModule } from "./modules/fx/fx.module";
import { AdminModule } from "./modules/iam/admin/admin.module";
import { ApiKeysModule } from "./modules/iam/api-keys/api-keys.module";
import { AuditModule } from "./modules/iam/audit/audit.module";
import { AuthModule } from "./modules/iam/auth/auth.module";
import { RbacModule } from "./modules/iam/rbac/rbac.module";
import { InsightsModule } from "./modules/insights/insights.module";
import { ObservabilityModule } from "./observability/observability.module";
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
    CreativeIdentityModule,
    AnalyticsModule,
    RecommendationsModule,
    InsightsModule,
    DataHealthModule,
    FormulasModule,
    FxModule,
    ContractModule,
    ObservabilityModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
