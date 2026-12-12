import { Inject, Logger, Module } from "@nestjs/common";
import { Redis } from "ioredis";
import { Pool } from "pg";

import { AUTH_OPTIONS } from "./auth.config";
import { AuthController } from "./auth.controller";
import { SessionGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { DEFAULT_SCRYPT_PARAMS } from "./password";
import { RedisSessionStore } from "./session/redis-session-store";
import { SESSION_STORE } from "./session/session-store";
import { PgUserRepository } from "./users/pg-user-repository";
import { USER_REPOSITORY } from "./users/user-repository";
import { loadApiEnv } from "../../../env";

import type { AuthOptions } from "./auth.config";
import type { OnModuleDestroy } from "@nestjs/common";

const PG_POOL = Symbol("PG_POOL");
const REDIS_CLIENT = Symbol("REDIS_CLIENT");
const DEFAULT_REDIS_URL = "redis://localhost:6379";

function createPool(): Pool {
  const pool = new Pool({ connectionString: loadApiEnv().DATABASE_URL });
  const logger = new Logger("PostgresPool");
  pool.on("error", (error) => {
    logger.error(`idle client error: ${error.message}`);
  });
  return pool;
}

function createRedis(): Redis {
  const redis = new Redis(loadApiEnv().REDIS_URL ?? DEFAULT_REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 2 });
  const logger = new Logger("Redis");
  redis.on("error", (error) => {
    logger.error(`connection error: ${error.message}`);
  });
  return redis;
}

function createOptions(): AuthOptions {
  return { cookieSecure: loadApiEnv().COOKIE_SECURE, scryptParams: DEFAULT_SCRYPT_PARAMS, now: () => new Date() };
}

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionGuard,
    { provide: AUTH_OPTIONS, useFactory: createOptions },
    { provide: PG_POOL, useFactory: createPool },
    { provide: REDIS_CLIENT, useFactory: createRedis },
    { provide: USER_REPOSITORY, useFactory: (pool: Pool) => new PgUserRepository(pool), inject: [PG_POOL] },
    { provide: SESSION_STORE, useFactory: (redis: Redis) => new RedisSessionStore(redis), inject: [REDIS_CLIENT] },
  ],
  exports: [AuthService, SessionGuard, SESSION_STORE, USER_REPOSITORY],
})
export class AuthModule implements OnModuleDestroy {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
    await this.pool.end();
  }
}
