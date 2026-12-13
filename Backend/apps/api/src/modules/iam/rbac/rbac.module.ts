import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";

import { ACCESS_CACHE } from "./access.cache";
import { AccessGuard } from "./access.guard";
import { ACCESS_REPOSITORY } from "./access.repository";
import { AccessService } from "./access.service";
import { DefaultRolesSeeder } from "./default-roles.seeder";
import { PermissionsController } from "./permissions.controller";
import { PgAccessRepository } from "./pg-access-repository";
import { RedisAccessCache } from "./redis-access-cache";
import { AuthModule, PG_POOL, REDIS_CLIENT } from "../auth/auth.module";

import type { Redis } from "ioredis";
import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [PermissionsController],
  providers: [
    AccessService,
    DefaultRolesSeeder,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: ACCESS_REPOSITORY, useFactory: (pool: Pool) => new PgAccessRepository(pool), inject: [PG_POOL] },
    { provide: ACCESS_CACHE, useFactory: (redis: Redis) => new RedisAccessCache(redis), inject: [REDIS_CLIENT] },
  ],
  exports: [AccessService],
})
export class RbacModule {}
