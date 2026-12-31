import { readFileSync } from "node:fs";

import { API_PREFIX } from "./api-prefix";
import { buildOpenApiDocument, type OpenApiDocument } from "./document";
import { OPENAPI_PATH, renderOpenApiYaml } from "./generate";
import { createRbacTestApp } from "../modules/iam/rbac/testing/rbac-test-app";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";

const IMPLEMENTED = new Set([
  "POST /auth/login",
  "POST /auth/logout",
  "GET /auth/me",
  "POST /auth/password",
  "PUT /auth/avatar",
  "POST /auth/2fa/setup",
  "POST /auth/2fa/verify",
  "POST /auth/2fa/disable",
  "POST /auth/step-up",
  "GET /audit",
  "GET /permissions",
  "GET /credentials",
  "POST /credentials",
  "GET /data-health/reconciliation",
  "POST /data-health/reconcile",
  "POST /data-health/sync-hours",
  "GET /llm-keys",
  "POST /llm-keys",
  "POST /llm-keys/test-draft",
  "PATCH /llm-keys/{id}",
  "DELETE /llm-keys/{id}",
  "PUT /llm-keys/{id}/secret",
  "POST /llm-keys/{id}/test",
  "PUT /credentials/{id}",
  "PATCH /credentials/{id}",
  "DELETE /credentials/{id}",
  "GET /ai-purpose-settings",
  "PUT /ai-purpose-settings",
  "GET /apps",
  "POST /apps",
  "PUT /apps/{id}",
  "GET /apps/{id}/revenue-settings",
  "PUT /apps/{id}/revenue-settings",
  "GET /apps/{id}/winning-pattern",
  "GET /apps/{id}/creative-cost",
  "GET /unmapped-campaigns",
  "GET /ad-accounts",
  "GET /ad-accounts/summary",
  "POST /ad-accounts/tracking",
  "PATCH /ad-accounts/{id}",
  "GET /adjust-mappings",
  "POST /adjust-mappings/sync",
  "PUT /adjust-mappings/{app_id}",
  "PUT /campaigns/{id}/app",
  "GET /users",
  "POST /users",
  "PATCH /users/{id}",
  "GET /users/{id}/overrides",
  "PUT /users/{id}/overrides",
  "PUT /users/{id}/app-scope",
  "GET /roles",
  "POST /roles",
  "PUT /roles/{id}",
  "DELETE /roles/{id}",
  "DELETE /users/{id}",
  "GET /teams",
  "POST /teams",
  "PUT /teams/{id}",
  "DELETE /teams/{id}",
  "GET /settings/security",
  "PUT /settings/security",
  "GET /api-keys",
  "POST /api-keys",
  "DELETE /api-keys/{id}",
  "GET /naming-conventions",
  "POST /naming-conventions",
  "POST /naming-conventions/{id}/preview",
  "GET /overview",
  "GET /campaigns",
  "GET /campaigns/{id}",
  "GET /campaigns/{id}/daily",
  "GET /campaigns/{id}/countries",
  "GET /creatives",
  "GET /creatives/summary",
  "GET /creatives/{id}",
  "GET /creatives/{id}/daily",
  "PUT /creatives/{id}/attributes",
  "GET /creative-attributes/performance",
  "POST /creatives/merge",
  "POST /creatives/{id}/split",
  "POST /recommendations",
  "PATCH /recommendations/{id}",
  "GET /insights",
  "PATCH /insights/{id}",
  "GET /data-health/gaps",
  "GET /data-health/freshness",
  "GET /data-health/anomaly-holds",
  "POST /data-health/anomaly-holds/{id}/release",
  "GET /data-health/alerts",
  "GET /data-health/summary",
  "GET /data-health/keys",
  "GET /data-health/keys/{id}/requests",
  "GET /formula-versions",
  "POST /formula-versions",
  "POST /formula-versions/{id}/activate",
  "GET /fx-rates",
  "PUT /fx-rates/{date}",
]);

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

function concretePath(path: string): string {
  return path.replace(/\{date\}/g, "2026-12-12").replace(/\{[a-z_]+\}/g, "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21");
}

describe("api contract", () => {
  let app: NestFastifyApplication;
  let document: OpenApiDocument;
  let adminHeaders: Record<string, string>;

  beforeAll(async () => {
    const t = await createRbacTestApp({ fullApp: true });
    app = t.app;
    adminHeaders = await t.addUser("contract-admin", { roleCode: "admin" });
    document = buildOpenApiDocument(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it("matches the committed Backend/contracts/openapi.yaml (run pnpm openapi:gen)", async () => {
    expect(readFileSync(OPENAPI_PATH, "utf8")).toBe(await renderOpenApiYaml(document));
  });

  it("answers every stub with 501 NOT_IMPLEMENTED for a caller who holds every permission", async () => {
    const fastify = app.getHttpAdapter().getInstance();
    const failures: string[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      for (const method of METHODS) {
        if (!(item as Record<string, unknown>)[method]) continue;
        if (IMPLEMENTED.has(`${method.toUpperCase()} ${path}`)) continue;
        const response = await fastify.inject({
          method: method.toUpperCase() as Uppercase<(typeof METHODS)[number]>,
          url: `${API_PREFIX}${concretePath(path)}`,
          headers: adminHeaders,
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

  it("turns an anonymous caller away from every route except login", async () => {
    const fastify = app.getHttpAdapter().getInstance();
    const failures: string[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      for (const method of METHODS) {
        if (!(item as Record<string, unknown>)[method] || `${method.toUpperCase()} ${path}` === "POST /auth/login")
          continue;
        const response = await fastify.inject({
          method: method.toUpperCase() as Uppercase<(typeof METHODS)[number]>,
          url: `${API_PREFIX}${concretePath(path)}`,
          ...(method === "get" || method === "delete" ? {} : { payload: {} }),
        });
        if (response.statusCode !== 401 && response.statusCode !== 403) {
          failures.push(`${method} ${path} -> ${String(response.statusCode)}`);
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
