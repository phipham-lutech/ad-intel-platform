import { Inject, Logger, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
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
import { StepUpGuard } from "../step-up/require-step-up";
import { StepUpController } from "../step-up/step-up.controller";
import { StepUpService } from "../step-up/step-up.service";
import { RedisStepUpStore, STEP_UP_STORE } from "../step-up/step-up.store";
import { AttemptGate } from "../two-factor/attempt-gate";
import { PgTwoFactorRepository } from "../two-factor/pg-two-factor-repository";
import { parseEncryptionKey } from "../two-factor/secret-box";
import { TwoFactorEnforcementGuard } from "../two-factor/two-factor-enforcement.guard";
import { RedisTwoFactorStore, TWO_FACTOR_STORE } from "../two-factor/two-factor-store";
import { TWO_FACTOR_OPTIONS } from "../two-factor/two-factor.config";
import { TwoFactorController } from "../two-factor/two-factor.controller";
import { TWO_FACTOR_REPOSITORY } from "../two-factor/two-factor.repository";
import { TwoFactorService } from "../two-factor/two-factor.service";

import type { AuthOptions } from "./auth.config";
import type { TwoFactorOptions } from "../two-factor/two-factor.config";
import type { OnModuleDestroy } from "@nestjs/common";

export const PG_POOL = Symbol("PG_POOL");
export const REDIS_CLIENT = Symbol("REDIS_CLIENT");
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

function createTwoFactorOptions(): TwoFactorOptions {
  const raw = loadApiEnv().TWO_FACTOR_ENCRYPTION_KEY;
  const encryptionKey = parseEncryptionKey(raw);
  if (raw !== undefined && encryptionKey === null) {
    throw new Error("TWO_FACTOR_ENCRYPTION_KEY must be 32 bytes encoded as base64 or hex");
  }
  return { encryptionKey };
}

@Module({
  controllers: [AuthController, TwoFactorController, StepUpController],
  providers: [
    AuthService,
    SessionGuard,
    TwoFactorService,
    StepUpService,
    StepUpGuard,
    AttemptGate,
    { provide: APP_GUARD, useClass: TwoFactorEnforcementGuard },
    { provide: TWO_FACTOR_OPTIONS, useFactory: createTwoFactorOptions },
    { provide: TWO_FACTOR_REPOSITORY, useFactory: (pool: Pool) => new PgTwoFactorRepository(pool), inject: [PG_POOL] },
    { provide: TWO_FACTOR_STORE, useFactory: (redis: Redis) => new RedisTwoFactorStore(redis), inject: [REDIS_CLIENT] },
    { provide: STEP_UP_STORE, useFactory: (redis: Redis) => new RedisStepUpStore(redis), inject: [REDIS_CLIENT] },
    { provide: AUTH_OPTIONS, useFactory: createOptions },
    { provide: PG_POOL, useFactory: createPool },
    { provide: REDIS_CLIENT, useFactory: createRedis },
    { provide: USER_REPOSITORY, useFactory: (pool: Pool) => new PgUserRepository(pool), inject: [PG_POOL] },
    { provide: SESSION_STORE, useFactory: (redis: Redis) => new RedisSessionStore(redis), inject: [REDIS_CLIENT] },
  ],
  exports: [
    AUTH_OPTIONS,
    AuthService,
    SessionGuard,
    StepUpService,
    StepUpGuard,
    SESSION_STORE,
    USER_REPOSITORY,
    PG_POOL,
    REDIS_CLIENT,
  ],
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
