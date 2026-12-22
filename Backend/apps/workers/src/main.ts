import "reflect-metadata";

import { installGracefulShutdown, NestLoggerAdapter, shutdownGraceMs } from "@adintel/shared";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

import { createWorkersLogger, WorkersObservability } from "./observability/workers-observability";
import { WorkersModule } from "./workers.module";

async function bootstrap(): Promise<void> {
  // Install a redacting JSON logger before Nest boots, so module-init lines and boot errors are JSON and redacted too.
  Logger.overrideLogger(new NestLoggerAdapter(createWorkersLogger()));
  const app = await NestFactory.createApplicationContext(WorkersModule);
  const logger = app.get(WorkersObservability).logger;
  app.useLogger(new NestLoggerAdapter(logger));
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
}

void bootstrap();
