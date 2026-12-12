import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { handlers } from "./handlers";

import type { AppsResponse, CampaignListResponse, ErrorResponse, MeResponse, OverviewResponse } from "./contract";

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
  const response = await fetch(`http://localhost${path}`, init);
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const getApps = async (init?: RequestInit): Promise<Reply<AppsResponse>> => {
  const reply = await request("/api/v1/apps", init);
  return { status: reply.status, body: reply.body as AppsResponse };
};

const getOverview = async (query = ""): Promise<Reply<OverviewResponse>> => {
  const reply = await request(`/api/v1/overview${query}`);
  return { status: reply.status, body: reply.body as OverviewResponse };
};

const getCampaigns = async (query = "", init?: RequestInit): Promise<Reply<CampaignListResponse>> => {
  const reply = await request(`/api/v1/campaigns${query}`, init);
  return { status: reply.status, body: reply.body as CampaignListResponse };
};

const getCampaignError = async (init: RequestInit): Promise<Reply<ErrorResponse>> => {
  const reply = await request("/api/v1/campaigns", init);
  return { status: reply.status, body: reply.body as ErrorResponse };
};

describe("GET /api/v1/auth/me", () => {
  it("returns the signed-in user with a role code", async () => {
    const reply = await request("/api/v1/auth/me");
    const body = reply.body as MeResponse;
    expect(reply.status).toBe(200);
    expect(body.name.length).toBeGreaterThan(0);
    expect(["viewer", "operator", "admin"]).toContain(body.role);
  });
});

describe("GET /api/v1/apps", () => {
  it("lists apps with id and name", async () => {
    const { status, body } = await getApps();
    expect(status).toBe(200);
    expect(body.apps.length).toBeGreaterThanOrEqual(2);
    const first = body.apps[0];
    expect(typeof first?.id).toBe("string");
    expect(typeof first?.name).toBe("string");
  });
});

describe("GET /api/v1/overview", () => {
  it("returns six KPIs with decimal strings, never numbers", async () => {
    const { body } = await getOverview();
    expect(body.kpis.map((k) => k.key)).toEqual(["spend", "installs", "cpi", "roasD7", "winners", "dataTrust"]);
    expect(body.kpis[0]?.value).toBe("412860.00");
    expect(typeof body.kpis[0]?.value).toBe("string");
  });

  it("reports Pending as null and keeps it distinct from a zero string", async () => {
    const { body } = await getOverview("?app=com.lutech.fitplan&os=ios");
    const installs = body.kpis.find((k) => k.key === "installs");
    expect(installs?.value).toBeNull();
    const winners = body.kpis.find((k) => k.key === "winners");
    expect(winners?.value).toBe("0");
  });

  it("returns a daily series covering the requested window with a null ROAS for immature cohorts", async () => {
    const { body } = await getOverview("?from=2026-12-01&to=2026-12-12");
    expect(body.series).toHaveLength(12);
    expect(body.series[0]?.date).toBe("2026-12-01");
    expect(body.series.at(-1)?.date).toBe("2026-12-12");
    expect(body.series.at(-1)?.roasD7).toBeNull();
    expect(typeof body.series[0]?.spend).toBe("string");
  });
});

describe("GET /api/v1/campaigns", () => {
  it("returns decimal strings for money and nulls for Pending", async () => {
    const { body } = await getCampaigns("?limit=100");
    expect(body.rows.length).toBeGreaterThan(5);
    for (const row of body.rows) {
      expect(typeof row.spend).toBe("string");
      expect(row.installs === null || typeof row.installs === "string").toBe(true);
    }
    expect(body.rows.some((r) => r.installs === null)).toBe(true);
    expect(body.rows.some((r) => r.installs === "0")).toBe(true);
    const pending = body.rows.filter((r) => r.installs === null);
    for (const row of pending) expect(row.cpi).toBeNull();
  });

  it("filters by app, os, platform and label", async () => {
    const { body } = await getCampaigns("?os=ios&platform=tiktok&limit=100");
    expect(body.rows.length).toBeGreaterThan(0);
    for (const row of body.rows) {
      expect(row.os).toBe("ios");
      expect(row.platform).toBe("tiktok");
    }
    const winners = await getCampaigns("?label=winner&limit=100");
    for (const row of winners.body.rows) expect(row.label).toBe("winner");
    const byApp = await getCampaigns("?app=com.lutech.sortmaster&limit=100");
    for (const row of byApp.body.rows) expect(row.appId).toBe("com.lutech.sortmaster");
  });

  it("reports label counts for the active filters regardless of the label filter", async () => {
    const all = await getCampaigns("?limit=100");
    const sum = Object.values(all.body.labelCounts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(all.body.total);
    const winners = await getCampaigns("?label=winner");
    expect(winners.body.labelCounts).toEqual(all.body.labelCounts);
  });

  it("sorts by spend descending and puts Pending last when sorting by CPI", async () => {
    const spend = await getCampaigns("?sort=spend&dir=desc&limit=100");
    const values = spend.body.rows.map((r) => Number(r.spend));
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const cpi = await getCampaigns("?sort=cpi&dir=asc&limit=100");
    const firstPending = cpi.body.rows.findIndex((r) => r.cpi === null);
    expect(firstPending).toBeGreaterThan(0);
    expect(cpi.body.rows.slice(firstPending).every((r) => r.cpi === null)).toBe(true);
  });

  it("paginates with an opaque cursor until exhausted", async () => {
    const first = await getCampaigns("?limit=5");
    expect(first.body.rows).toHaveLength(5);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await getCampaigns(`?limit=5&cursor=${first.body.nextCursor ?? ""}`);
    expect(second.body.rows[0]?.id).not.toBe(first.body.rows[0]?.id);
    const everything: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const page: Reply<CampaignListResponse> = await getCampaigns(`?limit=7${cursor ? `&cursor=${cursor}` : ""}`);
      everything.push(...page.body.rows.map((r) => r.id));
      cursor = page.body.nextCursor;
    }
    expect(new Set(everything).size).toBe(everything.length);
    expect(everything).toHaveLength(first.body.total);
  });

  it("exposes five gates per row in the fixed order", async () => {
    const { body } = await getCampaigns("?limit=3");
    expect(body.rows[0]?.gates.map((g) => g.key)).toEqual(["days", "spend", "installs", "trust", "stability"]);
  });
});

describe("error simulation", () => {
  it("returns an UPPER_SNAKE code with no localized text when asked to fail", async () => {
    const { status, body } = await getCampaignError({ headers: { "x-mock-error": "1" } });
    expect(status).toBe(500);
    expect(body.code).toBe("MOCK_FORCED_ERROR");
    expect(body.code).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });

  it("can delay responses to exercise loading states", async () => {
    const started = Date.now();
    await getApps({ headers: { "x-mock-delay": "120" } });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
  });
});
