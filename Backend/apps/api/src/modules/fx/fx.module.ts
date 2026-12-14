import { Module } from "@nestjs/common";

import { FX_EVENT_PUBLISHER, RedisFxEventPublisher } from "./fx-event.publisher";
import { FxController } from "./fx.controller";
import { FX_REPOSITORY } from "./fx.repository";
import { FxService } from "./fx.service";
import { PgFxRepository } from "./pg-fx-repository";
import { AuthModule, PG_POOL, REDIS_CLIENT } from "../iam/auth/auth.module";

import type { Redis } from "ioredis";
import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [FxController],
  providers: [
    FxService,
    { provide: FX_REPOSITORY, useFactory: (pool: Pool) => new PgFxRepository(pool), inject: [PG_POOL] },
    {
      provide: FX_EVENT_PUBLISHER,
      useFactory: (redis: Redis) => new RedisFxEventPublisher(redis),
      inject: [REDIS_CLIENT],
    },
  ],
})
export class FxModule {}
