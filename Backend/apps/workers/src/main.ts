import "reflect-metadata";

import { NestLoggerAdapter } from "@adintel/shared";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

import { createWorkersLogger, WorkersObservability } from "./observability/workers-observability";
import { WorkersModule } from "./workers.module";

async function bootstrap(): Promise<void> {
  // Install a redacting JSON logger before Nest boots, so module-init lines and boot errors are JSON and redacted too.
  Logger.overrideLogger(new NestLoggerAdapter(createWorkersLogger()));
  const app = await NestFactory.createApplicationContext(WorkersModule);
  app.useLogger(new NestLoggerAdapter(app.get(WorkersObservability).logger));
  app.enableShutdownHooks();
}

void bootstrap();
