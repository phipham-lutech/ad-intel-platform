import "reflect-metadata";

import { installGracefulShutdown, NestLoggerAdapter, shutdownGraceMs } from "@adintel/shared";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";

import { AppModule } from "./app.module";
import { loadApiEnv } from "./env";
import { createApiLogger } from "./observability/api-logger";
import { APP_LOGGER } from "./observability/observability.tokens";
import { configureApiPrefix } from "./openapi/api-prefix";

import type { Logger as AppLogger } from "@adintel/shared";

async function bootstrap(): Promise<void> {
  const env = loadApiEnv();
  if (!env.DATABASE_URL || !env.REDIS_URL) throw new Error("DATABASE_URL and REDIS_URL are required");
  // Install a redacting JSON logger before Nest boots, so module-init lines and boot errors are JSON and redacted too.
  Logger.overrideLogger(new NestLoggerAdapter(createApiLogger()));
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  const logger = app.get<AppLogger>(APP_LOGGER);
  app.useLogger(new NestLoggerAdapter(logger));
  configureApiPrefix(app);
  installGracefulShutdown({
    close: () => app.close(),
    graceMs: shutdownGraceMs(),
    log: {
      info: (message) => {
        logger.info(message);
      },
      error: (message) => {
        logger.error(message);
      },
    },
  });
  await app.listen(env.API_PORT, env.API_HOST);
}

void bootstrap();
