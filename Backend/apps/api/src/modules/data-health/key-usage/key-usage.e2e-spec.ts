import { randomUUID } from "node:crypto";

import { reportingToday, shiftDate } from "../../analytics/analytics.queries";
import { createOperationsTestApp } from "../testing/operations-test-app";

import type { KeyRequestDaysView, KeyUsageView } from "./key-usage.service";
import type { OperationsTestApp } from "../testing/operations-test-app";

describe("key usage API", () => {
  let t: OperationsTestApp;
  let operator: Record<string, string>;
  const today = reportingToday(new Date());

  beforeEach(async () => {
    t = await createOperationsTestApp();
    operator = await t.addUser("operator", { roleCode: "operator", grants: ["data_health.view"] });
  });

  afterEach(async () => {
    await t.app.close();
  });

  const list = async (): Promise<KeyUsageView[]> => {
    const response = await t.request("GET", "/data-health/keys", { headers: operator });
    expect(response.status).toBe(200);
    return (response.body as { items: KeyUsageView[] }).items;
  };

  it("lists each key with its status and the requests of today, yesterday and the last 7 days", async () => {
    const meta = t.keyUsage.addKey({ status: "error", lastErrorCode: "META_190" });
    t.keyUsage.requests.push(
      { keyId: meta.id, date: today, requests: 12 },
      { keyId: meta.id, date: shiftDate(today, -1), requests: 30 },
      { keyId: meta.id, date: shiftDate(today, -6), requests: 5 },
      { keyId: meta.id, date: shiftDate(today, -7), requests: 100 },
    );

    expect(await list()).toEqual([
      {
        id: meta.id,
        type: "platform",
        provider: "meta",
        label: "Meta system user",
        status: "error",
        last_error_code: "META_190",
        cooldown_until: null,
        counted_from: "2026-01-01",
        requests_today: 12,
        requests_yesterday: 30,
        requests_last_7_days: 47,
      },
    ]);
  });

  it("tells a day without requests from a day that was not counted", async () => {
    t.keyUsage.addKey({ countedFrom: today });
    t.keyUsage.addKey({ countedFrom: null });

    expect(await list()).toMatchObject([
      { requests_today: 0, requests_yesterday: null, requests_last_7_days: 0 },
      { requests_today: null, requests_yesterday: null, requests_last_7_days: null },
    ]);
  });

  it("shows an AI key as active again once its wait is over", async () => {
    const until = new Date(Date.now() + 60_000);
    t.keyUsage.addKey({ type: "ai", provider: "gemini", status: "cooling", cooldownUntil: until });
    t.keyUsage.addKey({ type: "ai", provider: "gemini", status: "cooling", cooldownUntil: new Date(0) });

    expect(await list()).toMatchObject([
      { status: "cooling", cooldown_until: until.toISOString() },
      { status: "active", cooldown_until: null },
    ]);
  });

  it("gives every day of the asked range, null before the counting began", async () => {
    const key = t.keyUsage.addKey({ countedFrom: shiftDate(today, -1) });
    t.keyUsage.requests.push({ keyId: key.id, date: today, requests: 4 });
    t.keyUsage.requests.push({ keyId: randomUUID(), date: today, requests: 99 });

    const response = await t.request("GET", `/data-health/keys/${key.id}/requests?days=3`, { headers: operator });
    expect(response).toEqual({
      status: 200,
      body: {
        counted_from: shiftDate(today, -1),
        days: [
          { date: shiftDate(today, -2), requests: null },
          { date: shiftDate(today, -1), requests: 0 },
          { date: today, requests: 4 },
        ],
      },
    });

    const byDefault = await t.request("GET", `/data-health/keys/${key.id}/requests`, { headers: operator });
    expect((byDefault.body as KeyRequestDaysView).days).toHaveLength(30);
  });

  it("refuses a bad range, a malformed id and an unknown key", async () => {
    const key = t.keyUsage.addKey();
    const get = async (path: string): Promise<number> =>
      (await t.request("GET", `/data-health/keys/${path}`, { headers: operator })).status;

    expect(await get(`${key.id}/requests?days=0`)).toBe(400);
    expect(await get(`${key.id}/requests?days=91`)).toBe(400);
    expect(await get("nope/requests")).toBe(400);
    expect(await get(`${randomUUID()}/requests`)).toBe(404);
  });

  it("needs data_health.view", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    const key = t.keyUsage.addKey();
    expect((await t.request("GET", "/data-health/keys", { headers: viewer })).status).toBe(403);
    expect((await t.request("GET", `/data-health/keys/${key.id}/requests`, { headers: viewer })).status).toBe(403);
    expect((await t.request("GET", "/data-health/keys")).status).toBe(401);
  });
});
