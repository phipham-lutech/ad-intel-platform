import { Module } from "@nestjs/common";

import { DataHealthController } from "./data-health.controller";
import { DATA_HEALTH_REPOSITORY } from "./data-health.repository";
import { DataHealthService } from "./data-health.service";
import { HOLD_EVENT_PUBLISHER, RedisHoldEventPublisher } from "./hold-event.publisher";
import { KeyUsageController } from "./key-usage/key-usage.controller";
import { KEY_USAGE_REPOSITORY } from "./key-usage/key-usage.repository";
import { KeyUsageService } from "./key-usage/key-usage.service";
import { PgKeyUsageRepository } from "./key-usage/pg-key-usage-repository";
import { PgDataHealthRepository } from "./pg-data-health-repository";
import { AuthModule, PG_POOL, REDIS_CLIENT } from "../iam/auth/auth.module";

import type { Redis } from "ioredis";
import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [DataHealthController, KeyUsageController],
  providers: [
    DataHealthService,
    KeyUsageService,
    {
      provide: KEY_USAGE_REPOSITORY,
      useFactory: (pool: Pool) => new PgKeyUsageRepository(pool),
      inject: [PG_POOL],
    },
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
