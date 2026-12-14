import { redisStreamSource } from "@adintel/shared";
import { Inject, Module, type OnModuleDestroy } from "@nestjs/common";
import { Redis } from "ioredis";

import { loadWorkersEnv } from "./env";
import { HealthServer } from "./health.server";
import { WorkersObservability } from "./observability/workers-observability";

const REDIS_METRICS = Symbol("REDIS_METRICS");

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

@Module({
  providers: [
    { provide: REDIS_METRICS, useFactory: createMetricsRedis },
    { provide: WorkersObservability, useFactory: createObservability, inject: [REDIS_METRICS] },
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
export class WorkersModule implements OnModuleDestroy {
  constructor(@Inject(REDIS_METRICS) private readonly redis: Redis | null) {}

  onModuleDestroy(): void {
    this.redis?.disconnect();
  }
}
