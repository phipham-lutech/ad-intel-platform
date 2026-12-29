import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { AppModule } from "../app.module";
import { configureApiPrefix } from "./api-prefix";
import { buildOpenApiDocument, type OpenApiDocument } from "./document";

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

const REQUIRED_OPERATIONS: readonly (readonly [string, string])[] = [
  ["post", "/auth/login"],
  ["post", "/auth/logout"],
  ["get", "/auth/me"],
  ["post", "/auth/2fa/setup"],
  ["post", "/auth/2fa/verify"],
  ["post", "/auth/2fa/disable"],
  ["post", "/auth/step-up"],
  ["post", "/auth/password"],
  ["put", "/auth/avatar"],
  ["get", "/apps"],
  ["get", "/ad-accounts"],
  ["get", "/credentials"],
  ["get", "/adjust-mappings"],
  ["get", "/naming-conventions"],
  ["get", "/overview"],
  ["get", "/campaigns"],
  ["get", "/campaigns/{id}"],
  ["get", "/creatives"],
  ["get", "/creatives/summary"],
  ["get", "/creatives/{id}"],
  ["put", "/creatives/{id}/attributes"],
  ["post", "/creatives/merge"],
  ["post", "/creatives/{id}/split"],
  ["get", "/insights"],
  ["patch", "/insights/{id}"],
  ["get", "/lift"],
  ["post", "/recommendations"],
  ["patch", "/recommendations/{id}"],
  ["get", "/data-health/gaps"],
  ["get", "/data-health/anomaly-holds"],
  ["post", "/data-health/anomaly-holds/{id}/release"],
  ["get", "/data-health/alerts"],
  ["get", "/formula-versions"],
  ["get", "/fx-rates"],
  ["put", "/fx-rates/{date}"],
  ["get", "/users"],
  ["get", "/roles"],
  ["get", "/permissions"],
  ["get", "/users/{id}/overrides"],
  ["put", "/users/{id}/overrides"],
  ["put", "/users/{id}/app-scope"],
  ["get", "/settings/security"],
  ["put", "/settings/security"],
];

interface Operation {
  operationId?: string;
  security?: Record<string, string[]>[];
  responses: Record<string, { content?: Record<string, { example?: unknown; schema?: unknown }> }>;
}

function operations(document: OpenApiDocument): { method: string; path: string; operation: Operation }[] {
  const result: { method: string; path: string; operation: Operation }[] = [];
  for (const [path, item] of Object.entries(document.paths)) {
    const record = item as Record<string, Operation | undefined>;
    for (const method of HTTP_METHODS) {
      const operation = record[method];
      if (operation) result.push({ method, path, operation });
    }
  }
  return result;
}

describe("buildOpenApiDocument", () => {
  let app: NestFastifyApplication;
  let document: OpenApiDocument;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useLogger(false);
    configureApiPrefix(app);
    document = buildOpenApiDocument(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it("targets OpenAPI 3.1 with the /api/v1 server prefix", () => {
    expect(document.openapi).toBe("3.1.0");
    expect(document.servers).toEqual([{ url: "/api/v1" }]);
    expect(Object.keys(document.paths).every((path) => !path.startsWith("/api/v1"))).toBe(true);
    expect(document.paths).not.toHaveProperty("/healthz");
  });

  it.each(REQUIRED_OPERATIONS)("declares %s %s from spec 10.1", (method, path) => {
    const item = document.paths[path] as Record<string, unknown> | undefined;
    expect(item?.[method]).toBeDefined();
  });

  it("gives every response body an example", () => {
    const missing: string[] = [];
    for (const { method, path, operation } of operations(document)) {
      for (const [status, response] of Object.entries(operation.responses)) {
        for (const [mediaType, media] of Object.entries(response.content ?? {})) {
          if (media.example === undefined) missing.push(`${method} ${path} ${status} ${mediaType}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("documents the error convention as the default response of every operation", () => {
    for (const { operation } of operations(document)) {
      expect(operation.responses.default?.content?.["application/json"]?.schema).toEqual({
        $ref: "#/components/schemas/ErrorResponse",
      });
    }
    const schemas = document.components?.schemas ?? {};
    expect(schemas.ErrorResponse).toMatchObject({
      required: ["code"],
      properties: { code: { type: "string", pattern: "^[A-Z][A-Z0-9_]*$" }, params: { type: "object" } },
    });
  });

  it("uses cursor pagination for list endpoints", () => {
    const schemas = document.components?.schemas ?? {};
    for (const name of ["CampaignPage", "CreativePage", "AppPage", "UserPage", "AuditLogPage"]) {
      expect(schemas[name]).toMatchObject({
        required: ["items", "next_cursor"],
        properties: { items: { type: "array" }, next_cursor: { type: ["string", "null"] } },
      });
    }
    const listCampaigns = (document.paths["/campaigns"] as { get: { parameters: { name: string }[] } }).get;
    const names = listCampaigns.parameters.map((parameter) => parameter.name);
    expect(names).toEqual(expect.arrayContaining(["cursor", "limit"]));
  });

  it("uses unique, explicit operation ids", () => {
    const ids = operations(document).map(({ operation }) => operation.operationId);
    expect(ids.every((id) => typeof id === "string" && /^[a-z][A-Za-z0-9]+$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("requires a session everywhere except login, and CSRF on unsafe methods", () => {
    for (const { method, path, operation } of operations(document)) {
      if (path === "/auth/login") {
        expect(operation.security).toEqual([]);
      } else if (method === "get") {
        expect(operation.security).toEqual([{ session: [] }]);
      } else {
        expect(operation.security).toEqual([{ session: [], csrf: [] }]);
      }
    }
  });

  it("emits no OpenAPI 3.0 nullable keyword", () => {
    expect(JSON.stringify(document)).not.toContain('"nullable"');
  });
});
