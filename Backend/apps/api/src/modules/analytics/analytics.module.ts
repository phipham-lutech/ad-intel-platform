import { Module } from "@nestjs/common";

import { AnalyticsReadModule } from "./analytics-read.module";
import { AnalyticsController, CreativeIntelligenceController, CreativesController } from "./analytics.controller";
import { ANALYTICS_READ_REPOSITORY } from "./analytics.repository";
import { ANALYTICS_CLOCK, AnalyticsService } from "./analytics.service";
import { DATA_CORE_ANALYTICS, HttpDataCoreAnalytics } from "./data-core.client";
import { dataCoreOptionsFromEnv } from "./data-core.options";
import { PgAnalyticsReadRepository } from "./pg-analytics-repository";
import { AuthModule, PG_POOL } from "../iam/auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule, AnalyticsReadModule],
  controllers: [AnalyticsController, CreativesController, CreativeIntelligenceController],
  providers: [
    AnalyticsService,
    { provide: ANALYTICS_CLOCK, useValue: () => new Date() },
    { provide: DATA_CORE_ANALYTICS, useFactory: () => new HttpDataCoreAnalytics(dataCoreOptionsFromEnv()) },
    {
      provide: ANALYTICS_READ_REPOSITORY,
      useFactory: (pool: Pool) => new PgAnalyticsReadRepository(pool),
      inject: [PG_POOL],
    },
  ],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
