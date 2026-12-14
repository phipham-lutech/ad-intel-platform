import { createOperationsTestApp } from "../data-health/testing/operations-test-app";

import type { OperationsTestApp } from "../data-health/testing/operations-test-app";

interface RateBody {
  rate_date: string;
  source_currency: string;
  target_currency: string;
  rate: string;
  provider: string;
  is_override: boolean;
  provisional: boolean;
  fetched_at: string;
}

const OVERRIDE = { source_currency: "USD", target_currency: "VND", rate: "25500.5" };

describe("fx rates API", () => {
  let t: OperationsTestApp;
  let admin: Record<string, string>;

  beforeEach(async () => {
    t = await createOperationsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin", allApps: true });
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("list", () => {
    it("returns the rate in force for each day in the range, the override winning over the provider row", async () => {
      t.fx.addRate("2026-12-10", "VND", "25400.00000000");
      t.fx.addRate("2026-12-11", "VND", "25410.00000000");
      t.fx.addRate("2026-12-12", "VND", "25420.00000000");
      await t.stepUp(admin);
      await t.request("PUT", "/fx-rates/2026-12-11", { headers: admin, payload: OVERRIDE });

      const response = await t.request("GET", "/fx-rates?from=2026-12-11&to=2026-12-12", { headers: admin });

      const items = (response.body as { items: RateBody[] }).items;
      expect(items.map((item) => [item.rate_date, item.rate, item.provider, item.is_override])).toEqual([
        ["2026-12-12", "25420.00000000", "vietcombank", false],
        ["2026-12-11", "25500.5", "override", true],
      ]);
      expect(items.every((item) => !item.provisional)).toBe(true);
    });

    it("shows a day still on Provisional FX with the rate of the latest earlier day and provisional true", async () => {
      t.fx.addRate("2026-12-10", "VND", "25400.00000000");
      t.fx.alerts.push({ rateDate: "2026-12-12", currency: "VND", status: "open" });

      const response = await t.request("GET", "/fx-rates?from=2026-12-10&to=2026-12-12", { headers: admin });

      const items = (response.body as { items: RateBody[] }).items;
      expect(items.map((item) => [item.rate_date, item.rate, item.provisional])).toEqual([
        ["2026-12-12", "25400.00000000", true],
        ["2026-12-10", "25400.00000000", false],
      ]);
    });

    it("filters by source currency", async () => {
      t.fx.addRate("2026-12-12", "VND", "25420.00000000");

      const usd = await t.request("GET", "/fx-rates?from=2026-12-12&to=2026-12-12&source_currency=USD", {
        headers: admin,
      });
      const eur = await t.request("GET", "/fx-rates?from=2026-12-12&to=2026-12-12&source_currency=EUR", {
        headers: admin,
      });

      expect((usd.body as { items: unknown[] }).items).toHaveLength(1);
      expect((eur.body as { items: unknown[] }).items).toHaveLength(0);
    });

    it("refuses a missing range, a reversed range, a range over a year and a bad currency", async () => {
      const field = (path: string): Promise<unknown> =>
        t.request("GET", path, { headers: admin }).then((response) => response.body);

      expect(await field("/fx-rates")).toEqual({ code: "VALIDATION_FAILED", params: { field: "from" } });
      expect(await field("/fx-rates?from=2026-12-12&to=2026-12-01")).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "to" },
      });
      expect(await field("/fx-rates?from=2025-01-01&to=2026-12-01")).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "to" },
      });
      expect(await field("/fx-rates?from=2026-02-30&to=2026-03-01")).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "from" },
      });
      expect(await field("/fx-rates?from=2026-12-01&to=2026-12-02&source_currency=usd")).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "source_currency" },
      });
    });

    it("needs fx.view", async () => {
      const viewer = await t.addUser("viewer", { roleCode: "viewer" });

      const response = await t.request("GET", "/fx-rates?from=2026-12-01&to=2026-12-02", { headers: viewer });

      expect(response.status).toBe(403);
    });
  });

  describe("override", () => {
    it("answers 401 STEP_UP_REQUIRED without a recent step-up, stores nothing and publishes nothing", async () => {
      const response = await t.request("PUT", "/fx-rates/2026-12-12", { headers: admin, payload: OVERRIDE });

      expect(response).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
      expect(t.fx.rows.size).toBe(0);
      expect(t.fxEvents.updated).toEqual([]);
    });

    it("stores an override beside the provider row, publishes fx.updated and audits before and after", async () => {
      t.fx.addRate("2026-12-12", "VND", "25420.00000000");
      await t.stepUp(admin);

      const response = await t.request("PUT", "/fx-rates/2026-12-12", { headers: admin, payload: OVERRIDE });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        rate_date: "2026-12-12",
        source_currency: "USD",
        target_currency: "VND",
        rate: "25500.5",
        provider: "override",
        is_override: true,
        provisional: false,
      });
      expect(t.fx.rows.size).toBe(2);
      expect(t.fxEvents.updated).toEqual([
        { rateDate: "2026-12-12", currency: "VND", rate: "25500.5", replacedProvisional: false },
      ]);
      expect(t.audit.entries.find((entry) => entry.action === "PUT /api/v1/fx-rates/{date}")).toMatchObject({
        entityType: "fx",
        entityId: "2026-12-12/VND",
        permission: "fx.override",
        before: { rate: "25420.00000000", provider: "vietcombank", is_override: false },
        after: { rate: "25500.5", provider: "override", is_override: true },
      });
    });

    it("replaces an earlier override of the day and reports replaced_provisional on a Provisional FX day", async () => {
      t.fx.alerts.push({ rateDate: "2026-12-12", currency: "VND", status: "open" });
      await t.stepUp(admin);

      await t.request("PUT", "/fx-rates/2026-12-12", { headers: admin, payload: OVERRIDE });
      await t.request("PUT", "/fx-rates/2026-12-12", { headers: admin, payload: { ...OVERRIDE, rate: "25600" } });

      expect(t.fx.rows.size).toBe(1);
      expect(t.fxEvents.updated.map((event) => [event.rate, event.replacedProvisional])).toEqual([
        ["25500.5", true],
        ["25600", false],
      ]);
      expect(t.fx.alerts[0]?.status).toBe("resolved");
      expect(t.audit.entries[1]?.before).toMatchObject({ rate: "25500.5", is_override: true });
    });

    it("rolls the override back when the event cannot be published", async () => {
      t.fx.addRate("2026-12-12", "VND", "25420.00000000");
      t.fxEvents.failNext = true;
      await t.stepUp(admin);

      const failed = await t.request("PUT", "/fx-rates/2026-12-12", { headers: admin, payload: OVERRIDE });

      expect(failed.status).toBe(500);
      expect(t.fx.rows.size).toBe(1);
      expect(t.audit.entries).toHaveLength(0);
    });

    it("refuses a bad date, a bad rate, the opposite currency pair and USD to USD", async () => {
      await t.stepUp(admin);
      const send = (date: string, payload: Record<string, unknown>) =>
        t.request("PUT", `/fx-rates/${date}`, { headers: admin, payload }).then((response) => response.body);

      expect(await send("2026-02-30", OVERRIDE)).toEqual({ code: "VALIDATION_FAILED", params: { field: "date" } });
      expect(await send("yesterday", OVERRIDE)).toEqual({ code: "VALIDATION_FAILED", params: { field: "date" } });
      for (const rate of ["0", "-5", "abc", "25,420", "1e5", "0.000000001", "1234567890123", "1.123456789"]) {
        expect(await send("2026-12-12", { ...OVERRIDE, rate })).toEqual({
          code: "VALIDATION_FAILED",
          params: { field: "rate" },
        });
      }
      expect(await send("2026-12-12", { ...OVERRIDE, rate: 25420 })).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "rate" },
      });
      expect(await send("2026-12-12", { source_currency: "VND", target_currency: "USD", rate: "25420" })).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "source_currency" },
      });
      expect(await send("2026-12-12", { ...OVERRIDE, target_currency: "USD" })).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "target_currency" },
      });
      expect(t.fx.rows.size).toBe(0);
      expect(t.fxEvents.updated).toEqual([]);
    });

    it("needs fx.override before step-up is looked at", async () => {
      const operator = await t.addUser("operator", { roleCode: "operator" });

      const response = await t.request("PUT", "/fx-rates/2026-12-12", { headers: operator, payload: OVERRIDE });

      expect(response).toEqual({
        status: 403,
        body: { code: "PERMISSION_DENIED", params: { permissions: ["fx.override"] } },
      });
    });
  });
});
