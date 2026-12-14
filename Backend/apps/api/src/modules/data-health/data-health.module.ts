import { Module } from "@nestjs/common";

import { DataHealthController } from "./data-health.controller";
import { DATA_HEALTH_REPOSITORY } from "./data-health.repository";
import { DataHealthService } from "./data-health.service";
import { HOLD_EVENT_PUBLISHER, RedisHoldEventPublisher } from "./hold-event.publisher";
import { PgDataHealthRepository } from "./pg-data-health-repository";
import { AuthModule, PG_POOL, REDIS_CLIENT } from "../iam/auth/auth.module";

import type { Redis } from "ioredis";
import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [DataHealthController],
  providers: [
    DataHealthService,
    {
      provide: DATA_HEALTH_REPOSITORY,
      useFactory: (pool: Pool) => new PgDataHealthRepository(pool),
      inject: [PG_POOL],
    },
    {
      provide: HOLD_EVENT_PUBLISHER,
      useFactory: (redis: Redis) => new RedisHoldEventPublisher(redis),
      inject: [REDIS_CLIENT],
    },
  ],
})
export class DataHealthModule {}
