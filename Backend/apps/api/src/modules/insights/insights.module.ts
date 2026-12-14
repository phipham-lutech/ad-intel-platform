import { Module } from "@nestjs/common";

import { InsightsController } from "./insights.controller";
import { INSIGHT_REPOSITORY } from "./insights.repository";
import { InsightsService } from "./insights.service";
import { PgInsightRepository } from "./pg-insight-repository";
import { AuthModule, PG_POOL } from "../iam/auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [InsightsController],
  providers: [
    InsightsService,
    { provide: INSIGHT_REPOSITORY, useFactory: (pool: Pool) => new PgInsightRepository(pool), inject: [PG_POOL] },
  ],
})
export class InsightsModule {}
