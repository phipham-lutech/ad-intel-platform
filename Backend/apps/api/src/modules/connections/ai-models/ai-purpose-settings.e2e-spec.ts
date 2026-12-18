import { createConnectionsTestApp } from "../testing/connections-test-app";

import type { ConnectionsTestApp } from "../testing/connections-test-app";

const CLAUDE_ROUTE = {
  purpose: "INSIGHT_DRAFT",
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  effort: "low",
  fallback_provider: "gemini",
  fallback_model: "gemini-2.5-flash",
};

const DEFAULT_ROUTE = {
  provider: null,
  model: null,
  effort: null,
  fallback_provider: null,
  fallback_model: null,
  updated_at: null,
};

describe("ai purpose settings", () => {
  let t: ConnectionsTestApp;
  let admin: Record<string, string>;

  beforeEach(async () => {
    t = await createConnectionsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin" });
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("lists every purpose on the built-in routing and the known models with their price", async () => {
    const response = await t.request("GET", "/ai-purpose-settings", { headers: admin });

    expect(response.status).toBe(200);
    const body = response.body as { items: unknown[]; models: { provider: string; model: string }[] };
    expect(body.items).toEqual([
      { purpose: "EVALUATION_EXPLAIN", ...DEFAULT_ROUTE },
      { purpose: "INSIGHT_DRAFT", ...DEFAULT_ROUTE },
      { purpose: "CREATIVE_ATTRIBUTES", ...DEFAULT_ROUTE },
    ]);
    expect(body.models).toContainEqual({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      input_usd_per_million_tokens: "2",
      output_usd_per_million_tokens: "10",
    });
  });

  it("saves a route, records who changed it and writes an audit row with before and after", async () => {
    const response = await t.request("PUT", "/ai-purpose-settings", {
      headers: admin,
      payload: { items: [CLAUDE_ROUTE] },
    });

    expect(response.status).toBe(200);
    const items = (response.body as { items: Record<string, unknown>[] }).items;
    expect(items[1]).toEqual({ ...CLAUDE_ROUTE, updated_at: "2026-12-14T08:00:00.000Z" });
    expect(t.aiSettings.rows.get("INSIGHT_DRAFT")?.updatedBy).toBe("admin");
    const audit = t.audit.entries.at(-1);
    expect(audit).toMatchObject({
      action: "PUT /api/v1/ai-purpose-settings",
      entityType: "connections",
      entityId: "INSIGHT_DRAFT",
      permission: "connections.manage",
    });
    expect(JSON.stringify(audit?.before)).toContain('"provider":null');
    expect(JSON.stringify(audit?.after)).toContain('"provider":"anthropic"');
  });

  it("resets a purpose to the built-in routing with provider null", async () => {
    await t.request("PUT", "/ai-purpose-settings", { headers: admin, payload: { items: [CLAUDE_ROUTE] } });

    const response = await t.request("PUT", "/ai-purpose-settings", {
      headers: admin,
      payload: {
        items: [
          {
            purpose: "INSIGHT_DRAFT",
            provider: null,
            model: null,
            effort: null,
            fallback_provider: null,
            fallback_model: null,
          },
        ],
      },
    });

    expect(response.status).toBe(200);
    expect(t.aiSettings.rows.size).toBe(0);
  });

  it.each([
    [
      "effort on a route without anthropic",
      { provider: "openai", model: "gpt-4.1-mini", fallback_provider: "gemini" },
      "items.0.effort",
    ],
    ["a model id with spaces", { model: "claude sonnet" }, "items.0.model"],
    ["a provider without a model", { model: null }, "items.0.model"],
    ["half a fallback", { fallback_model: null }, "items.0.fallback_model"],
    [
      "a fallback equal to the main model",
      { fallback_provider: "anthropic", fallback_model: "claude-sonnet-5-5" },
      "items.0.fallback_model",
    ],
    ["an unknown purpose", { purpose: "SOMETHING" }, "items.0.purpose"],
    ["an unknown effort", { effort: "extreme" }, "items.0.effort"],
  ])("answers 400 for %s and stores nothing", async (_name, patch, field) => {
    const response = await t.request("PUT", "/ai-purpose-settings", {
      headers: admin,
      payload: { items: [{ ...CLAUDE_ROUTE, ...patch }] },
    });

    expect(response).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field } } });
    expect(t.aiSettings.rows.size).toBe(0);
  });

  it("refuses the same purpose twice in one request", async () => {
    const response = await t.request("PUT", "/ai-purpose-settings", {
      headers: admin,
      payload: { items: [CLAUDE_ROUTE, CLAUDE_ROUTE] },
    });
    expect(response.status).toBe(400);
  });

  it("lets a viewer with connections.view read but not change the settings", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer", grants: ["connections.view"] });
    expect((await t.request("GET", "/ai-purpose-settings", { headers: viewer })).status).toBe(200);
    const put = await t.request("PUT", "/ai-purpose-settings", { headers: viewer, payload: { items: [CLAUDE_ROUTE] } });
    expect(put.status).toBe(403);
  });

  it("stores a Claude gateway credential with the custom headers encrypted", async () => {
    await t.stepUp(admin);
    const secret = {
      base_url: "https://gateway.example.test",
      auth_token: "gateway-token-0123456789",
      custom_headers: "X-Lutech-User: phuphi",
    };

    const response = await t.request("POST", "/credentials", {
      headers: admin,
      payload: { provider: "anthropic", kind: "gateway", label: "Lutech gateway", secret },
    });

    expect(response.status).toBe(201);
    expect(JSON.stringify(response.body)).not.toMatch(/gateway-token|phuphi/);
    const stored = [...t.store.credentials.values()][0];
    expect(JSON.parse(t.cipher.decrypt(stored?.secretEnc ?? ""))).toEqual(secret);
  });

  it("refuses an unknown secret field for a Gemini key", async () => {
    await t.stepUp(admin);
    const response = await t.request("POST", "/credentials", {
      headers: admin,
      payload: { provider: "gemini", kind: "api_key", label: "Gemini", secret: { api_key: "k", extra: "x" } },
    });
    expect(response).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field: "secret.extra" } } });
  });
});
