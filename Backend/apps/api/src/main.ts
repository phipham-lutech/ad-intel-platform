import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";

import { AppModule } from "./app.module";
import { loadApiEnv } from "./env";
import { configureApiPrefix } from "./openapi/api-prefix";

async function bootstrap(): Promise<void> {
  const env = loadApiEnv();
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  configureApiPrefix(app);
  app.enableShutdownHooks();
  await app.listen(env.API_PORT, env.API_HOST);
}

void bootstrap();
