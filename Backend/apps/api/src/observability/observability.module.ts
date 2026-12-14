import {
  createLogger,
  createMetricsRegistry,
  HttpMetrics,
  loadEnv,
  registerDataHealthMetrics,
  secretsFromEnv,
  type Logger,
  type QueryExecutor,
} from "@adintel/shared";
import { Inject, Module, type OnModuleInit } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { z } from "zod";

import { instrumentHttp, type ResponseHookHost } from "./http-instrumentation";
import { MetricsController } from "./metrics.controller";
import { APP_LOGGER, METRICS_DB, METRICS_REGISTRY, METRICS_TOKEN } from "./observability.tokens";
import { AuthModule, PG_POOL } from "../modules/iam/auth/auth.module";

import type { Registry } from "prom-client";

const tokenEnv = z.object({ METRICS_TOKEN: z.string().min(16).optional() });

@Module({
  imports: [AuthModule],
  controllers: [MetricsController],
  providers: [
    { provide: APP_LOGGER, useFactory: () => createLogger({ service: "api", secrets: secretsFromEnv(process.env) }) },
    { provide: METRICS_REGISTRY, useFactory: () => createMetricsRegistry("api") },
    { provide: METRICS_DB, useFactory: (pool: QueryExecutor) => pool, inject: [PG_POOL] },
    { provide: METRICS_TOKEN, useFactory: () => loadEnv(tokenEnv).METRICS_TOKEN ?? null },
  ],
  exports: [APP_LOGGER, METRICS_REGISTRY],
})
export class ObservabilityModule implements OnModuleInit {
  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @Inject(METRICS_REGISTRY) private readonly registry: Registry,
    @Inject(METRICS_DB) private readonly database: QueryExecutor,
    @Inject(APP_LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    registerDataHealthMetrics(this.registry, this.database, (collector, error) => {
      this.logger.warn({ collector, err: error }, "metric collector failed");
    });
    instrumentHttp(
      this.adapterHost.httpAdapter.getInstance<ResponseHookHost>(),
      new HttpMetrics(this.registry),
      this.logger,
    );
  }
}
