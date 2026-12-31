import { Logger } from "@nestjs/common";

import { ANALYTICS_READ_REPOSITORY } from "./analytics.repository";
import {
  AnalyticsAttributePerformance,
  AnalyticsCreativeCost,
  AnalyticsOverview,
  AnalyticsWinningPattern,
} from "./analytics.types";
import { DATA_CORE_ANALYTICS } from "./data-core.client";
import { contractExample } from "./testing/contract-examples";
import { FakeDataCore } from "./testing/fake-data-core";
import { MemoryAnalyticsRepository } from "./testing/memory-analytics-repository";
import { createRbacTestApp } from "../iam/rbac/testing/rbac-test-app";

import type { RbacTestApp } from "../iam/rbac/testing/rbac-test-app";

const BJ = "11111111-1111-4111-8111-111111111111";
const SM = "22222222-2222-4222-8222-222222222222";
const MISSING = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const RANGE = "from=2026-11-18&to=2026-12-17";

const performanceExample = contractExample(
  "analytics-attribute-performance.v1",
  AnalyticsAttributePerformance,
  "AnalyticsAttributePerformance",
  "one_platform",
);
const patternExample = contractExample(
  "analytics-winning-pattern.v1",
  AnalyticsWinningPattern,
  "AnalyticsWinningPattern",
  "ready",
);
const costExample = contractExample(
  "analytics-creative-cost.v1",
  AnalyticsCreativeCost,
  "AnalyticsCreativeCost",
  "compared",
);
const overviewExample = contractExample("analytics-overview.v1", AnalyticsOverview, "AnalyticsOverview", "busy");

describe("Creative Attribute Intelligence reads through data-core", () => {
  let t: RbacTestApp;
  let core: FakeDataCore;
  let bj: Record<string, string>;
  let everything: Record<string, string>;
  let nothing: Record<string, string>;

  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  beforeEach(async () => {
    core = new FakeDataCore({
      overview: overviewExample,
      campaigns: [],
      creatives: [],
      details: [],
      attributePerformance: performanceExample,
      winningPattern: patternExample,
      creativeCost: costExample,
    });
    const repository = new MemoryAnalyticsRepository();
    repository.apps.set(BJ, "Bubble Jam");
    repository.apps.set(SM, "Sky Merge");
    t = await createRbacTestApp({
      fullApp: true,
      overrides: [
        { token: DATA_CORE_ANALYTICS, value: core },
        { token: ANALYTICS_READ_REPOSITORY, value: repository },
      ],
    });
    bj = await t.addUser("bj-user", { roleCode: "viewer", appIds: [BJ] });
    everything = await t.addUser("all-user", { roleCode: "viewer", allApps: true });
    nothing = await t.addUser("no-app-user", { roleCode: "viewer" });
  });

  afterEach(async () => {
    await t.app.close();
  });

  const get = (path: string, headers: Record<string, string>) => t.request("GET", path, { headers });

  describe("attribute performance", () => {
    it("sends the user's Apps and the filters to data-core and relays the rows with the scope", async () => {
      const response = await get(
        `/creative-attributes/performance?${RANGE}&os=android&platform=meta&attribute=hook_type`,
        bj,
      );
      expect(response.status).toBe(200);
      expect(core.queries).toEqual([
        {
          endpoint: "attribute-performance",
          query: {
            app_ids: [BJ],
            os: "android",
            platform_code: "meta",
            range: { from: "2026-11-18", to: "2026-12-17" },
            cohort_age: "d7",
            attribute: "hook_type",
          },
        },
      ]);
      const body = response.body as { scope: unknown; total: { spend_usd: string }; items: { value: string }[] };
      expect(body.scope).toEqual({
        app_id: null,
        os: "android",
        platform: "meta",
        from: "2026-11-18",
        to: "2026-12-17",
        cohort_age: "d7",
        attribute: "hook_type",
      });
      expect(body.total.spend_usd).toBe("1500");
      expect(body.items.map((item) => item.value)).toEqual(["cliffhanger", "unknown", "1-2"]);
    });

    it("sends no App for an App outside the user's scope and for a user with no App", async () => {
      await get(`/creative-attributes/performance?${RANGE}&app_id=${SM}`, bj);
      await get(`/creative-attributes/performance?${RANGE}`, nothing);
      expect(core.queries.map((entry) => entry.query)).toMatchObject([{ app_ids: [] }, { app_ids: [] }]);
    });

    it("narrows an all-Apps user to the App asked for and takes another Cohort Age", async () => {
      await get(`/creative-attributes/performance?${RANGE}&app_id=${SM}&cohort_age=d3`, everything);
      expect(core.queries[0]?.query).toMatchObject({ app_ids: [SM], cohort_age: "d3" });
    });

    it.each([
      ["an Attribute that does not exist", "attribute=mood"],
      ["a Cohort Age that does not exist", "cohort_age=d2"],
      ["a range over 92 days", "from=2026-01-01&to=2026-12-17"],
    ])("answers 400 for %s", async (_name, query) => {
      const path = query.startsWith("from") ? query : `${RANGE}&${query}`;
      expect((await get(`/creative-attributes/performance?${path}`, bj)).status).toBe(400);
      expect(core.queries).toEqual([]);
    });
  });

  describe("winning pattern", () => {
    it("asks data-core for the App with the defaults and relays the pattern", async () => {
      const response = await get(`/apps/${BJ}/winning-pattern?${RANGE}`, bj);
      expect(response.status).toBe(200);
      expect(core.queries[0]?.query).toEqual({
        app_ids: [BJ],
        app_id: BJ,
        platform_code: null,
        range: { from: "2026-11-18", to: "2026-12-17" },
        cohort_age: "d7",
        ranking: "roas",
        min_spend_usd: "100",
      });
      expect(response.body).toMatchObject({
        app_id: BJ,
        status: "ready",
        ranking: "roas",
        min_spend: "100",
        candidates: 12,
        top_n: 3,
        top_creatives: [{ id: "0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d", metric: "1.62" }],
      });
    });

    it("sends the Ranking Metric, the minimum Spend and the Ad Platform asked for", async () => {
      await get(`/apps/${BJ}/winning-pattern?${RANGE}&ranking=hook_rate&min_spend=250.5&platform=meta`, bj);
      expect(core.queries[0]?.query).toMatchObject({
        ranking: "hook_rate",
        min_spend_usd: "250.5",
        platform_code: "meta",
      });
    });

    it("answers 404 APP_NOT_FOUND for an App outside the scope, a missing App and a bad id", async () => {
      for (const id of [SM, MISSING, "not-a-uuid"]) {
        const response = await get(`/apps/${id}/winning-pattern?${RANGE}`, bj);
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ code: "APP_NOT_FOUND" });
      }
      expect(core.queries).toEqual([]);
    });

    it.each([
      ["a Ranking Metric that does not exist", "ranking=cpi"],
      ["a negative minimum Spend", "min_spend=-5"],
      ["a minimum Spend that is not a number", "min_spend=lots"],
    ])("answers 400 for %s", async (_name, query) => {
      expect((await get(`/apps/${BJ}/winning-pattern?${RANGE}&${query}`, bj)).status).toBe(400);
      expect(core.queries).toEqual([]);
    });
  });

  describe("creative cost", () => {
    it("asks data-core for the App with the default minimum Spend and relays the kinds", async () => {
      const response = await get(`/apps/${BJ}/creative-cost?${RANGE}`, bj);
      expect(response.status).toBe(200);
      expect(core.queries).toEqual([
        {
          endpoint: "creative-cost",
          query: {
            app_ids: [BJ],
            app_id: BJ,
            platform_code: null,
            range: { from: "2026-11-18", to: "2026-12-17" },
            min_spend_usd: "20",
          },
        },
      ]);
      expect(response.body).toMatchObject({
        app_id: BJ,
        platform: "meta",
        min_spend: "20",
        total: { platform_cpi: { value: "0.1", pending: false }, compared: 46 },
      });
    });

    it("sends the minimum Spend and the Ad Platform asked for", async () => {
      await get(`/apps/${BJ}/creative-cost?${RANGE}&min_spend=5.5&platform=tiktok`, bj);
      expect(core.queries[0]?.query).toMatchObject({ min_spend_usd: "5.5", platform_code: "tiktok" });
    });

    it("answers 404 APP_NOT_FOUND for an App outside the scope, a missing App and a bad id", async () => {
      for (const id of [SM, MISSING, "not-a-uuid"]) {
        const response = await get(`/apps/${id}/creative-cost?${RANGE}`, bj);
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ code: "APP_NOT_FOUND" });
      }
      expect(core.queries).toEqual([]);
    });

    it.each(["min_spend=-5", "platform=Meta!", "from=2026-12-18"])("answers 400 for %s", async (query) => {
      expect((await get(`/apps/${BJ}/creative-cost?to=2026-12-17&${query}`, bj)).status).toBe(400);
      expect(core.queries).toEqual([]);
    });
  });

  describe("access", () => {
    it("turns away a caller who is not signed in", async () => {
      expect((await t.request("GET", `/creative-attributes/performance?${RANGE}`)).status).toBe(401);
      expect((await t.request("GET", `/apps/${BJ}/winning-pattern?${RANGE}`)).status).toBe(401);
      expect((await t.request("GET", `/apps/${BJ}/creative-cost?${RANGE}`)).status).toBe(401);
    });

    it("requires creatives.view", async () => {
      const none = await t.addUser("no-creatives", { roleCode: "viewer", revokes: ["creatives.view"], appIds: [BJ] });
      expect((await get(`/creative-attributes/performance?${RANGE}`, none)).status).toBe(403);
      expect((await get(`/apps/${BJ}/winning-pattern?${RANGE}`, none)).status).toBe(403);
      expect((await get(`/apps/${BJ}/creative-cost?${RANGE}`, none)).status).toBe(403);
      expect(core.queries).toEqual([]);
    });

    it("answers 503 ANALYTICS_UNAVAILABLE when data-core fails", async () => {
      core.failing = true;
      for (const path of [
        `/creative-attributes/performance?${RANGE}`,
        `/apps/${BJ}/winning-pattern?${RANGE}`,
        `/apps/${BJ}/creative-cost?${RANGE}`,
      ]) {
        const response = await get(path, bj);
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ code: "ANALYTICS_UNAVAILABLE" });
      }
    });
  });
});
