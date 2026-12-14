import { redisStreamSource } from "@adintel/shared";
import { Inject, Module, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { Redis } from "ioredis";

import { loadWorkersEnv } from "./env";
import { HealthServer } from "./health.server";
import { createIngestionHost, ingestionEnabled, type IngestionHost } from "./ingestion-host";
import { WorkersObservability } from "./observability/workers-observability";

const REDIS_METRICS = Symbol("REDIS_METRICS");
const INGESTION_HOST = Symbol("INGESTION_HOST");

function createMetricsRedis(): Redis | null {
  const url = loadWorkersEnv().REDIS_URL;
  if (url === undefined) return null;
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  redis.on("error", () => undefined);
  return redis;
}

function createObservability(redis: Redis | null): WorkersObservability {
  return new WorkersObservability(
    redis === null
      ? {}
      : {
          streams: redisStreamSource({
            xinfo: (...args) => redis.call("XINFO", ...args),
            xlen: (s) => redis.xlen(s),
          }),
        },
  );
}

function createIngestion(observability: WorkersObservability): IngestionHost | null {
  if (!ingestionEnabled(process.env)) {
    observability.logger.warn("ingestion pipeline is off: REDIS_URL and DATABASE_URL are both required");
    return null;
  }
  return createIngestionHost(observability);
}

@Module({
  providers: [
    { provide: REDIS_METRICS, useFactory: createMetricsRedis },
    { provide: WorkersObservability, useFactory: createObservability, inject: [REDIS_METRICS] },
    { provide: INGESTION_HOST, useFactory: createIngestion, inject: [WorkersObservability] },
    {
      provide: HealthServer,
      useFactory: (observability: WorkersObservability) => {
        const env = loadWorkersEnv();
        return new HealthServer(env.WORKERS_HEALTH_PORT, {
          metrics: () => observability.registry.metrics(),
          token: env.METRICS_TOKEN ?? null,
        });
      },
      inject: [WorkersObservability],
    },
  ],
})
export class WorkersModule implements OnApplicationBootstrap, OnModuleDestroy {
  constructor(
    @Inject(REDIS_METRICS) private readonly redis: Redis | null,
    @Inject(INGESTION_HOST) private readonly ingestion: IngestionHost | null,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ingestion?.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.ingestion?.close();
    this.redis?.disconnect();
  }
}
