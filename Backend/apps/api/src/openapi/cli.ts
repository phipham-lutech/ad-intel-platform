import "reflect-metadata";

import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";

import { AppModule } from "../app.module";
import { configureApiPrefix } from "./api-prefix";
import { buildOpenApiDocument } from "./document";
import { OPENAPI_PATH, renderOpenApiYaml, syncOpenApiFile } from "./generate";

async function run(): Promise<number> {
  const mode = process.argv.includes("--check") ? "check" : "write";
  Logger.overrideLogger(false);
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
  configureApiPrefix(app);
  const content = await renderOpenApiYaml(buildOpenApiDocument(app));
  await app.close();
  const result = syncOpenApiFile(mode, OPENAPI_PATH, content);
  if (!result.ok) {
    process.stderr.write(`openapi: ${result.message ?? "check failed"}\n`);
    return 1;
  }
  const state = result.changed ? "written" : "up to date";
  process.stdout.write(`openapi: ${OPENAPI_PATH} ${mode === "check" ? "matches the code" : state}\n`);
  return 0;
}

run().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`openapi: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exitCode = 1;
  },
);
