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
  daily_budget_usd: null,
  updated_at: null,
};

const DEFAULT_ROUTE_BODY = {
  provider: null,
  model: null,
  effort: null,
  fallback_provider: null,
  fallback_model: null,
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
    expect(items[1]).toEqual({ ...CLAUDE_ROUTE, daily_budget_usd: null, updated_at: "2026-12-14T08:00:00.000Z" });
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

  describe("daily budget", () => {
    const put = (items: Record<string, unknown>[]) =>
      t.request("PUT", "/ai-purpose-settings", { headers: admin, payload: { items } });
    const budgetOf = async (purpose: string): Promise<unknown> => {
      const response = await t.request("GET", "/ai-purpose-settings", { headers: admin });
      const items = (response.body as { items: { purpose: string; daily_budget_usd: unknown }[] }).items;
      return items.find((item) => item.purpose === purpose)?.daily_budget_usd;
    };

    it("sets the budget of a purpose that stays on the built-in routing", async () => {
      const response = await put([{ purpose: "CREATIVE_ATTRIBUTES", ...DEFAULT_ROUTE_BODY, daily_budget_usd: "5" }]);

      expect(response.status).toBe(200);
      expect(await budgetOf("CREATIVE_ATTRIBUTES")).toBe("5");
      expect(await budgetOf("INSIGHT_DRAFT")).toBeNull();
      expect(t.aiSettings.rows.size).toBe(0);
      expect(t.aiSettings.budgets.get("CREATIVE_ATTRIBUTES")).toBe("5.0000");
    });

    it("shows a stored limit without trailing zeros", async () => {
      await put([{ purpose: "INSIGHT_DRAFT", ...DEFAULT_ROUTE_BODY, daily_budget_usd: "2.50" }]);
      expect(await budgetOf("INSIGHT_DRAFT")).toBe("2.5");
      await put([{ purpose: "INSIGHT_DRAFT", ...DEFAULT_ROUTE_BODY, daily_budget_usd: "0" }]);
      expect(await budgetOf("INSIGHT_DRAFT")).toBe("0");
    });

    it("keeps the budget when the item leaves it out, and removes it with null", async () => {
      await put([{ ...CLAUDE_ROUTE, daily_budget_usd: "5" }]);

      await put([{ ...CLAUDE_ROUTE, model: "claude-opus-5-5" }]);
      expect(await budgetOf("INSIGHT_DRAFT")).toBe("5");

      await put([{ ...CLAUDE_ROUTE, model: "claude-opus-5-5", daily_budget_usd: null }]);
      expect(await budgetOf("INSIGHT_DRAFT")).toBeNull();
      expect(t.aiSettings.budgets.size).toBe(0);
    });

    it("does not touch updated_at of a route that is sent back unchanged", async () => {
      await put([CLAUDE_ROUTE]);
      const first = t.aiSettings.rows.get("INSIGHT_DRAFT")?.updatedAt;
      t.clock.current = new Date(t.clock.current.getTime() + 60_000);

      await put([{ ...CLAUDE_ROUTE, daily_budget_usd: "5" }]);

      expect(t.aiSettings.rows.get("INSIGHT_DRAFT")?.updatedAt).toEqual(first);
      expect(await budgetOf("INSIGHT_DRAFT")).toBe("5");
    });

    it("records the budget in the audit row", async () => {
      await put([{ purpose: "EVALUATION_EXPLAIN", ...DEFAULT_ROUTE_BODY, daily_budget_usd: "5" }]);
      const audit = t.audit.entries.at(-1);
      expect(JSON.stringify(audit?.before)).toContain('"daily_budget_usd":null');
      expect(JSON.stringify(audit?.after)).toContain('"daily_budget_usd":"5"');
    });

    it.each([["-1"], ["abc"], ["1.23456"], ["123456789"], [""], [5]])(
      "answers 400 for the budget %j and stores nothing",
      async (value) => {
        const response = await put([{ purpose: "INSIGHT_DRAFT", ...DEFAULT_ROUTE_BODY, daily_budget_usd: value }]);

        expect(response).toEqual({
          status: 400,
          body: { code: "VALIDATION_FAILED", params: { field: "items.0.daily_budget_usd" } },
        });
        expect(t.aiSettings.budgets.size).toBe(0);
      },
    );

    it("lets a viewer read the budget but not change it", async () => {
      await put([{ purpose: "INSIGHT_DRAFT", ...DEFAULT_ROUTE_BODY, daily_budget_usd: "5" }]);
      const viewer = await t.addUser("viewer", { roleCode: "viewer", grants: ["connections.view"] });

      const read = await t.request("GET", "/ai-purpose-settings", { headers: viewer });
      expect((read.body as { items: { daily_budget_usd: unknown }[] }).items[1]?.daily_budget_usd).toBe("5");
      const write = await t.request("PUT", "/ai-purpose-settings", {
        headers: viewer,
        payload: { items: [{ purpose: "INSIGHT_DRAFT", ...DEFAULT_ROUTE_BODY, daily_budget_usd: "9" }] },
      });
      expect(write.status).toBe(403);
      expect(t.aiSettings.budgets.get("INSIGHT_DRAFT")).toBe("5.0000");
    });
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
