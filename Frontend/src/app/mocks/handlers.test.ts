import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { APPS } from "./fixtures";
import { handlers } from "./handlers";

import type { Schemas } from "../../api/client";

const server = setupServer(...handlers);

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

interface Reply<T> {
  status: number;
  body: T;
}

const request = async (path: string, init?: RequestInit): Promise<Reply<unknown>> => {
  const response = await fetch(`http://localhost/api/v1${path}`, init);
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const getApps = async (init?: RequestInit): Promise<Reply<Schemas["AppPage"]>> => {
  const reply = await request("/apps", init);
  return { status: reply.status, body: reply.body as Schemas["AppPage"] };
};

const getOverview = async (query = ""): Promise<Reply<Schemas["Overview"]>> => {
  const reply = await request(`/overview${query}`);
  return { status: reply.status, body: reply.body as Schemas["Overview"] };
};

const getCampaigns = async (query = "", init?: RequestInit): Promise<Reply<Schemas["CampaignPage"]>> => {
  const reply = await request(`/campaigns${query}`, init);
  return { status: reply.status, body: reply.body as Schemas["CampaignPage"] };
};

const fitplan = APPS.find((app) => app.bundle_id === "com.lutech.fitplan");
const sortmaster = APPS.find((app) => app.bundle_id === "com.lutech.sortmaster");

describe("GET /api/v1/auth/me", () => {
  it("returns a Session with the CSRF token and a CurrentUser", async () => {
    const reply = await request("/auth/me");
    const body = reply.body as Schemas["Session"];
    expect(reply.status).toBe(200);
    expect(body.csrf_token.length).toBeGreaterThan(0);
    expect(body.user.display_name.length).toBeGreaterThan(0);
    expect(body.user.roles.length).toBeGreaterThan(0);
  });
});

describe("GET /api/v1/apps", () => {
  it("returns an AppPage with several apps and no further page", async () => {
    const { status, body } = await getApps();
    expect(status).toBe(200);
    expect(body.items.length).toBeGreaterThanOrEqual(3);
    expect(body.next_cursor).toBeNull();
    for (const app of body.items) {
      expect(app.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(app.name.length).toBeGreaterThan(0);
    }
  });
});

describe("GET /api/v1/overview", () => {
  it("returns decimal strings for money and typed Metrics, never numbers", async () => {
    const { body } = await getOverview();
    expect(body.kpis.spend).toBe("412860.0000");
    expect(body.kpis.roas_d7).toEqual({ pending: false, value: expect.any(String) as string });
    expect(typeof body.kpis.winners).toBe("number");
    expect(typeof body.kpis.data_trust).toBe("string");
  });

  it("reports Pending as pending:true and keeps it distinct from a confirmed zero", async () => {
    const { body } = await getOverview(`?app=${fitplan?.id ?? ""}&os=ios`);
    expect(body.kpis.installs).toEqual({ pending: true, value: null });
    expect(body.kpis.cpi.pending).toBe(true);
    expect(body.kpis.winners).toBe(0);
  });

  it("returns a daily series covering the window with pending ROAS for immature cohorts", async () => {
    const { body } = await getOverview("?from=2026-12-01&to=2026-12-12");
    expect(body.daily).toHaveLength(12);
    expect(body.daily[0]?.date).toBe("2026-12-01");
    expect(body.daily.at(-1)?.date).toBe("2026-12-12");
    expect(body.daily.at(-1)?.roas_d7).toEqual({ pending: true, value: null });
    expect(body.daily[0]?.roas_d7.pending).toBe(false);
    expect(typeof body.daily[0]?.spend).toBe("string");
  });

  it("varies from day to day instead of following a smooth curve", async () => {
    const { body } = await getOverview("?from=2026-11-13&to=2026-12-12");
    const spend = body.daily.map((point) => Number(point.spend));
    const steps = spend.slice(1).map((value, index) => value - (spend[index] ?? 0));
    const reversals = steps.slice(1).filter((step, index) => Math.sign(step) !== Math.sign(steps[index] ?? 0)).length;
    expect(reversals).toBeGreaterThanOrEqual(8);
  });

  it("splits spend by Ad Platform and lists recent Label changes", async () => {
    const { body } = await getOverview();
    expect(body.by_platform.map((entry) => entry.platform).sort()).toEqual(["google", "meta", "tiktok"]);
    expect(body.recent_label_changes.length).toBeGreaterThan(0);
  });
});

describe("GET /api/v1/campaigns", () => {
  it("returns decimal strings for money and Pending metrics", async () => {
    const { body } = await getCampaigns("?limit=100");
    expect(body.items.length).toBeGreaterThan(5);
    for (const row of body.items) {
      expect(typeof row.spend).toBe("string");
      expect(row.spend).toMatch(/^\d+\.\d{4}$/);
    }
    expect(body.items.some((row) => row.cpi.pending)).toBe(true);
    expect(body.items.some((row) => row.roas_d7.pending)).toBe(true);
    expect(body.items.some((row) => !row.roas_d7.pending && Number(row.roas_d7.value) === 0)).toBe(true);
    for (const row of body.items.filter((item) => item.cpi.pending)) expect(row.cpi.value).toBeNull();
  });

  it("filters by app, os, platform and label", async () => {
    const { body } = await getCampaigns("?os=ios&platform=tiktok&limit=100");
    expect(body.items.length).toBeGreaterThan(0);
    for (const row of body.items) {
      expect(row.os).toBe("ios");
      expect(row.platform).toBe("tiktok");
    }
    const winners = await getCampaigns("?label=winner&limit=100");
    expect(winners.body.items.length).toBeGreaterThan(0);
    for (const row of winners.body.items) expect(row.label).toBe("winner");
    const byApp = await getCampaigns(`?app_id=${sortmaster?.id ?? ""}&limit=100`);
    expect(byApp.body.items.length).toBeGreaterThan(0);
    for (const row of byApp.body.items) expect(row.app_id).toBe(sortmaster?.id);
  });

  it("sorts by spend descending and puts Pending last when sorting by CPI", async () => {
    const spend = await getCampaigns("?sort=spend&order=desc&limit=100");
    const values = spend.body.items.map((row) => Number(row.spend));
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const cpi = await getCampaigns("?sort=cpi&order=asc&limit=100");
    const firstPending = cpi.body.items.findIndex((row) => row.cpi.pending);
    expect(firstPending).toBeGreaterThan(0);
    expect(cpi.body.items.slice(firstPending).every((row) => row.cpi.pending)).toBe(true);
  });

  it("paginates with an opaque cursor until exhausted", async () => {
    const first = await getCampaigns("?limit=5");
    expect(first.body.items).toHaveLength(5);
    expect(first.body.next_cursor).toEqual(expect.any(String));
    const second = await getCampaigns(`?limit=5&cursor=${first.body.next_cursor ?? ""}`);
    expect(second.body.items[0]?.id).not.toBe(first.body.items[0]?.id);
    const everything: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const page: Reply<Schemas["CampaignPage"]> = await getCampaigns(`?limit=7${cursor ? `&cursor=${cursor}` : ""}`);
      everything.push(...page.body.items.map((row) => row.id));
      cursor = page.body.next_cursor;
    }
    expect(new Set(everything).size).toBe(everything.length);
    expect(everything).toHaveLength((await getCampaigns("?limit=100")).body.items.length);
  });

  it("exposes five gates per row in the fixed order", async () => {
    const { body } = await getCampaigns("?limit=3");
    expect(body.items[0]?.gates.map((gate) => gate.gate)).toEqual([
      "g1_days",
      "g2_spend",
      "g3_installs",
      "g4_trust",
      "g5_stability",
    ]);
  });

  it("flags platform-only rows and keeps a missing score as null", async () => {
    const { body } = await getCampaigns("?limit=100");
    expect(body.items.some((row) => row.platform_only)).toBe(true);
    expect(body.items.some((row) => row.score === null)).toBe(true);
  });
});

describe("endpoints without a hand-written handler", () => {
  it("answer with the example from the openapi contract", async () => {
    const reply = await request("/insights?status=new");
    expect(reply.status).toBe(200);
    expect(reply.body).toHaveProperty("items");
  });
});

describe("error simulation", () => {
  it("returns an UPPER_SNAKE code and params with no localized text when asked to fail", async () => {
    const { status, body } = await request("/campaigns", { headers: { "x-mock-error": "1" } });
    const error = body as Schemas["ErrorResponse"];
    expect(status).toBe(500);
    expect(error.code).toBe("MOCK_FORCED_ERROR");
    expect(error.code).toMatch(/^[A-Z][A-Z0-9_]*$/);
    expect(error.params).toEqual({});
  });

  it("can delay responses to exercise loading states", async () => {
    const started = Date.now();
    await getApps({ headers: { "x-mock-delay": "120" } });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
  });
});
