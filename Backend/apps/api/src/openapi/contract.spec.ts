import { readFileSync } from "node:fs";

import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { AppModule } from "../app.module";
import { API_PREFIX, configureApiPrefix } from "./api-prefix";
import { buildOpenApiDocument, type OpenApiDocument } from "./document";
import { OPENAPI_PATH, renderOpenApiYaml } from "./generate";

const IMPLEMENTED = new Set([
  "POST /auth/login",
  "POST /auth/logout",
  "GET /auth/me",
  "POST /auth/password",
  "POST /auth/2fa/setup",
  "POST /auth/2fa/verify",
  "POST /auth/2fa/disable",
  "POST /auth/step-up",
  "GET /audit",
]);

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

function concretePath(path: string): string {
  return path.replace(/\{date\}/g, "2026-12-12").replace(/\{[a-z_]+\}/g, "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21");
}

describe("api contract", () => {
  let app: NestFastifyApplication;
  let document: OpenApiDocument;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useLogger(false);
    configureApiPrefix(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    document = buildOpenApiDocument(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it("matches the committed Backend/contracts/openapi.yaml (run pnpm openapi:gen)", async () => {
    expect(readFileSync(OPENAPI_PATH, "utf8")).toBe(await renderOpenApiYaml(document));
  });

  it("answers every stub with 501 NOT_IMPLEMENTED under the API prefix", async () => {
    const fastify = app.getHttpAdapter().getInstance();
    const failures: string[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      for (const method of METHODS) {
        if (!(item as Record<string, unknown>)[method]) continue;
        if (IMPLEMENTED.has(`${method.toUpperCase()} ${path}`)) continue;
        const response = await fastify.inject({
          method: method.toUpperCase() as Uppercase<(typeof METHODS)[number]>,
          url: `${API_PREFIX}${concretePath(path)}`,
          ...(method === "get" || method === "delete" ? {} : { payload: {} }),
        });
        const body: unknown = response.json();
        if (response.statusCode !== 501 || JSON.stringify(body) !== '{"code":"NOT_IMPLEMENTED"}') {
          failures.push(`${method} ${path} -> ${String(response.statusCode)} ${response.body}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps /healthz outside the API prefix", async () => {
    const response = await app.getHttpAdapter().getInstance().inject({ method: "GET", url: "/healthz" });
    expect(response.statusCode).toBe(200);
  });
});
