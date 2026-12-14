import "reflect-metadata";

import { NestLoggerAdapter } from "@adintel/shared";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";

import { AppModule } from "./app.module";
import { loadApiEnv } from "./env";
import { APP_LOGGER } from "./observability/observability.tokens";
import { configureApiPrefix } from "./openapi/api-prefix";

import type { Logger } from "@adintel/shared";

async function bootstrap(): Promise<void> {
  const env = loadApiEnv();
  if (!env.DATABASE_URL || !env.REDIS_URL) throw new Error("DATABASE_URL and REDIS_URL are required");
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  app.useLogger(new NestLoggerAdapter(app.get<Logger>(APP_LOGGER)));
  configureApiPrefix(app);
  app.enableShutdownHooks();
  await app.listen(env.API_PORT, env.API_HOST);
}

void bootstrap();
