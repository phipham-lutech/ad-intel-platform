import { Logger } from "@nestjs/common";

import { ANALYTICS_READ_REPOSITORY } from "./analytics.repository";
import {
  AnalyticsCampaignDetail,
  AnalyticsCampaignList,
  AnalyticsCountryReport,
  AnalyticsCreativeList,
  AnalyticsCreativeSummary,
  AnalyticsDailyReport,
  AnalyticsOverview,
} from "./analytics.types";
import { DATA_CORE_ANALYTICS } from "./data-core.client";
import { contractExample, firstOf } from "./testing/contract-examples";
import { FakeDataCore } from "./testing/fake-data-core";
import { MemoryAnalyticsRepository } from "./testing/memory-analytics-repository";
import { createRbacTestApp } from "../iam/rbac/testing/rbac-test-app";

import type { CampaignRow } from "./analytics.types";
import type { RbacTestApp } from "../iam/rbac/testing/rbac-test-app";

const BJ = "11111111-1111-4111-8111-111111111111";
const SM = "22222222-2222-4222-8222-222222222222";
const BJ_CAMPAIGN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SM_CAMPAIGN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BJ_CREATIVE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SM_CREATIVE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RANGE = "from=2026-11-13&to=2026-12-12";

const campaignExample = firstOf(
  contractExample("analytics-campaign-list.v1", AnalyticsCampaignList, "AnalyticsCampaignList", "page").rows,
);
const creativeExample = firstOf(
  contractExample("analytics-creative-list.v1", AnalyticsCreativeList, "AnalyticsCreativeList", "page").rows,
);
const detailExample = contractExample(
  "analytics-campaign-detail.v1",
  AnalyticsCampaignDetail,
  "AnalyticsCampaignDetail",
  "evaluated",
);
const overviewExample = contractExample("analytics-overview.v1", AnalyticsOverview, "AnalyticsOverview", "busy");
const dailyExample = contractExample(
  "analytics-daily-report.v1",
  AnalyticsDailyReport,
  "AnalyticsDailyReport",
  "report",
);
const countryExample = contractExample(
  "analytics-country-report.v1",
  AnalyticsCountryReport,
  "AnalyticsCountryReport",
  "report",
);

const summaryExample = contractExample(
  "analytics-creative-summary.v1",
  AnalyticsCreativeSummary,
  "AnalyticsCreativeSummary",
  "busy",
);

function campaign(id: string, appId: string, name: string): CampaignRow {
  return { ...campaignExample, campaign_id: id, app_id: appId, name };
}

function detailFor(id: string, appId: string): typeof detailExample {
  return { ...detailExample, campaign: { ...detailExample.campaign, campaign_id: id, app_id: appId } };
}

interface Items<T> {
  items: T[];
  next_cursor: string | null;
}

describe("dashboard API reads through data-core", () => {
  let t: RbacTestApp;
  let core: FakeDataCore;
  let repository: MemoryAnalyticsRepository;
  let bj: Record<string, string>;
  let sm: Record<string, string>;
  let everything: Record<string, string>;
  let nothing: Record<string, string>;

  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  beforeEach(async () => {
    core = new FakeDataCore({
      overview: overviewExample,
      campaigns: [campaign(BJ_CAMPAIGN, BJ, "BJ | Android | VN"), campaign(SM_CAMPAIGN, SM, "SM | Android | VN")],
      creatives: [
        { ...creativeExample, creative_id: BJ_CREATIVE, app_id: BJ, display_name: "BJ hook" },
        { ...creativeExample, creative_id: SM_CREATIVE, app_id: SM, display_name: "SM hook" },
      ],
      creativeSummary: summaryExample,
      details: [detailFor(BJ_CAMPAIGN, BJ), detailFor(SM_CAMPAIGN, SM)],
      dailyReport: dailyExample,
      countryReport: countryExample,
    });
    repository = new MemoryAnalyticsRepository();
    repository.apps.set(BJ, "Bubble Jam");
    repository.apps.set(SM, "Sky Merge");
    repository.creativeApps.set(BJ_CREATIVE, BJ);
    repository.creativeApps.set(SM_CREATIVE, SM);
    repository.campaigns.set(BJ_CAMPAIGN, {
      id: BJ_CAMPAIGN,
      adAccountId: "ad-account-bj",
      externalId: "bj-ext",
      appId: BJ,
    });
    repository.campaigns.set(SM_CAMPAIGN, {
      id: SM_CAMPAIGN,
      adAccountId: "ad-account-sm",
      externalId: "sm-ext",
      appId: SM,
    });
    t = await createRbacTestApp({
      fullApp: true,
      overrides: [
        { token: DATA_CORE_ANALYTICS, value: core },
        { token: ANALYTICS_READ_REPOSITORY, value: repository },
      ],
    });
    bj = await t.addUser("bj-user", { roleCode: "viewer", appIds: [BJ] });
    sm = await t.addUser("sm-user", { roleCode: "viewer", appIds: [SM] });
    everything = await t.addUser("all-user", { roleCode: "viewer", allApps: true });
    nothing = await t.addUser("no-app-user", { roleCode: "viewer" });
  });

  afterEach(async () => {
    await t.app.close();
  });

  const get = (path: string, headers: Record<string, string>) => t.request("GET", path, { headers });

  describe("App Scope", () => {
    it("shows a user scoped to BJ the BJ Campaigns and never the SM ones", async () => {
      const response = await get(`/campaigns?${RANGE}`, bj);
      expect(response.status).toBe(200);
      const page = response.body as Items<{ id: string; app_id: string }>;
      expect(page.items.map((item) => item.id)).toEqual([BJ_CAMPAIGN]);
      expect(JSON.stringify(response.body)).not.toContain(SM_CAMPAIGN);
      expect(core.queries[0]?.query).toMatchObject({ app_ids: [BJ] });
    });

    it("cannot reach an SM Campaign, Creative or Overview by asking for the SM App", async () => {
      const asked = await get(`/campaigns?${RANGE}&app_id=${SM}`, bj);
      expect((asked.body as Items<unknown>).items).toEqual([]);
      expect(core.queries[0]?.query).toMatchObject({ app_ids: [] });

      const creatives = await get(`/creatives?${RANGE}&app_id=${SM}`, bj);
      expect((creatives.body as Items<unknown>).items).toEqual([]);

      const summary = await get(`/creatives/summary?${RANGE}&app_id=${SM}`, bj);
      expect(summary.body).toMatchObject({ creatives: 0, latest_delivery_date: null });

      const overview = await get(`/overview?${RANGE}&app=${SM}`, bj);
      expect(overview.status).toBe(200);
      expect(core.queries[3]?.query).toMatchObject({ app_ids: [] });
    });

    it("answers 404 for the detail of an SM Campaign, the same as for a Campaign that does not exist", async () => {
      const foreign = await get(`/campaigns/${SM_CAMPAIGN}`, bj);
      const missing = await get("/campaigns/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", bj);
      expect(foreign.status).toBe(404);
      expect(foreign.body).toEqual({ code: "CAMPAIGN_NOT_FOUND" });
      expect(missing).toEqual(foreign);
      expect(core.queries).toEqual([]);
    });

    it("answers 404 for a Campaign id that is not a UUID", async () => {
      expect((await get("/campaigns/not-a-uuid", bj)).status).toBe(404);
    });

    it("lets a user scoped to SM see SM only", async () => {
      const page = (await get(`/creatives?${RANGE}`, sm)).body as Items<{ id: string }>;
      expect(page.items.map((item) => item.id)).toEqual([SM_CREATIVE]);
    });

    it("sends every App to data-core for a user whose scope covers all Apps", async () => {
      const page = (await get(`/campaigns?${RANGE}`, everything)).body as Items<{ id: string }>;
      expect(page.items.map((item) => item.id)).toEqual([BJ_CAMPAIGN, SM_CAMPAIGN]);
      expect(core.queries[0]?.query).toMatchObject({ app_ids: [BJ, SM] });
    });

    it("narrows an all-Apps user to the App they ask for", async () => {
      await get(`/campaigns?${RANGE}&app_id=${SM.toUpperCase()}`, everything);
      expect(core.queries[0]?.query).toMatchObject({ app_ids: [SM] });
    });

    it("sends an empty App list, meaning no App, for a user with no App assigned", async () => {
      const page = (await get(`/campaigns?${RANGE}`, nothing)).body as Items<unknown>;
      expect(page.items).toEqual([]);
      expect(core.queries[0]?.query).toMatchObject({ app_ids: [] });
    });
  });

  describe("data-core failure", () => {
    it.each([
      ["overview", `/overview?${RANGE}`],
      ["campaigns", `/campaigns?${RANGE}`],
      ["campaign detail", `/campaigns/${BJ_CAMPAIGN}`],
      ["creatives", `/creatives?${RANGE}`],
      ["creative summary", `/creatives/summary?${RANGE}`],
    ])("answers 503 ANALYTICS_UNAVAILABLE on %s", async (_name, path) => {
      core.failing = true;
      const response = await get(path, bj);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ code: "ANALYTICS_UNAVAILABLE" });
    });
  });

  describe("data-core that breaks the App Scope", () => {
    it.each([
      ["campaigns", `/campaigns?${RANGE}`],
      ["creatives", `/creatives?${RANGE}`],
    ])("answers 503 instead of leaking another App's %s", async (_name, path) => {
      core.ignoresAppScope = true;
      const response = await get(path, bj);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ code: "ANALYTICS_UNAVAILABLE" });
      expect(JSON.stringify(response.body)).not.toContain(SM);
    });

    it("answers 503 when the Campaign detail data-core sent belongs to another App", async () => {
      core.data.details.splice(0, core.data.details.length, detailFor(BJ_CAMPAIGN, SM));
      core.ignoresAppScope = true;
      const response = await get(`/campaigns/${BJ_CAMPAIGN}`, bj);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ code: "ANALYTICS_UNAVAILABLE" });
    });
  });

  describe("access", () => {
    it("turns away a caller who is not signed in", async () => {
      expect((await t.request("GET", `/campaigns?${RANGE}`)).status).toBe(401);
      expect(core.queries).toEqual([]);
    });

    it("requires the view permission of each screen", async () => {
      const headers = await t.addUser("no-perm", {
        roleCode: "viewer",
        revokes: ["campaigns.view", "overview.view"],
        appIds: [BJ],
      });
      for (const path of [`/campaigns?${RANGE}`, `/overview?${RANGE}`, `/campaigns/${BJ_CAMPAIGN}`]) {
        expect((await get(path, headers)).status).toBe(403);
      }
      expect((await get(`/creatives?${RANGE}`, headers)).status).toBe(200);
      const none = await t.addUser("no-creatives", { roleCode: "viewer", revokes: ["creatives.view"], appIds: [BJ] });
      expect((await get(`/creatives?${RANGE}`, none)).status).toBe(403);
      expect((await get(`/creatives/summary?${RANGE}`, none)).status).toBe(403);
      expect(core.queries).toHaveLength(1);
    });
  });

  describe("creative summary", () => {
    it("relays the counts of data-core for the filters, and is not read as a Creative id", async () => {
      const response = await get(`/creatives/summary?${RANGE}&os=android&platform=meta`, bj);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        creatives: summaryExample.creatives,
        with_ai_attributes: summaryExample.ai_attributed,
        multi_campaign: summaryExample.multi_campaign,
        latest_delivery_date: summaryExample.latest_delivery_date,
      });
      expect(core.queries).toEqual([
        {
          endpoint: "creative-summary",
          query: {
            app_ids: [BJ],
            os: "android",
            platform_code: "meta",
            range: { from: "2026-11-13", to: "2026-12-12" },
          },
        },
      ]);
    });

    it("refuses a range that ends before it starts", async () => {
      expect((await get("/creatives/summary?from=2026-12-12&to=2026-11-13", bj)).status).toBe(400);
      expect(core.queries).toEqual([]);
    });
  });

  describe("repeated reads", () => {
    it("asks data-core once for the same overview, list and summary", async () => {
      const paths = ["/overview", "/campaigns", "/creatives", "/creatives/summary"];
      for (const path of paths.map((name) => `${name}?${RANGE}`)) {
        const first = await get(path, bj);
        expect(first.status).toBe(200);
        expect(await get(path, bj)).toEqual(first);
      }
      expect(core.queries.map((item) => item.endpoint)).toEqual([
        "overview",
        "campaign-list",
        "creative-list",
        "creative-summary",
      ]);
    });

    it("never gives one App Scope the answer of another", async () => {
      for (const [path, own] of [
        ["/creatives", SM_CREATIVE],
        ["/campaigns", SM_CAMPAIGN],
      ] as const) {
        await get(`${path}?${RANGE}`, bj);
        const page = (await get(`${path}?${RANGE}`, sm)).body as Items<{ id: string }>;
        expect(page.items.map((item) => item.id)).toEqual([own]);
      }
      expect(core.queries).toHaveLength(4);
    });

    it("asks again after a failure", async () => {
      core.failing = true;
      expect((await get(`/creatives?${RANGE}`, bj)).status).toBe(503);
      core.failing = false;
      expect((await get(`/creatives?${RANGE}`, bj)).status).toBe(200);
    });
  });

  describe("overview", () => {
    it("relays the KPIs, daily series, platform split and label changes of data-core", async () => {
      const response = await get(`/overview?${RANGE}&os=android&platform=meta`, bj);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        kpis: {
          spend: "45210.7700",
          installs: { value: "18234", pending: true },
          cpi: { value: "2.4794", pending: true },
          roas_d7: { value: "0.3812", pending: true },
          winners: 12,
          data_trust: "91.4",
        },
        by_platform: [{ platform: "meta", spend: "30120.0000" }],
      });
      expect(core.queries[0]).toEqual({
        endpoint: "overview",
        query: {
          app_ids: [BJ],
          os: "android",
          platform_code: "meta",
          range: { from: "2026-11-13", to: "2026-12-12" },
          cohort_age: "d7",
        },
      });
    });

    it("treats os=all as no OS filter", async () => {
      await get(`/overview?${RANGE}&os=all`, bj);
      expect(core.queries[0]?.query).toMatchObject({ os: null, platform_code: null });
    });

    it("passes a null Data Trust through instead of inventing a number", async () => {
      core.data.overview = { ...overviewExample, kpis: { ...overviewExample.kpis, data_trust: null } };
      const response = await get(`/overview?${RANGE}`, bj);
      expect(response.body).toMatchObject({ kpis: { data_trust: null } });
    });

    it.each([
      ["a missing range", "/overview"],
      ["a range that ends before it starts", "/overview?from=2026-12-12&to=2026-11-13"],
      ["a range over 92 days", "/overview?from=2026-09-01&to=2026-12-12"],
      ["an impossible date", "/overview?from=2026-02-30&to=2026-03-01"],
      ["an unknown OS", `/overview?${RANGE}&os=windows`],
      ["an App id that is not a UUID", `/overview?${RANGE}&app=bubble`],
    ])("answers 400 VALIDATION_FAILED for %s", async (_name, path) => {
      const response = await get(path, bj);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: "VALIDATION_FAILED" });
      expect(core.queries).toEqual([]);
    });

    it("accepts a range of exactly 92 days", async () => {
      expect((await get("/overview?from=2026-09-12&to=2026-12-12", bj)).status).toBe(200);
    });
  });

  describe("campaigns", () => {
    it("maps a row to the dashboard shape with the App name", async () => {
      const page = (await get(`/campaigns?${RANGE}`, bj)).body as Items<unknown>;
      expect(page.items[0]).toEqual({
        id: BJ_CAMPAIGN,
        name: "BJ | Android | VN",
        platform: "google",
        os: "android",
        app_id: BJ,
        app_name: "Bubble Jam",
        spend: "812.3300",
        cpi: { value: "2.0258", pending: false },
        roas_d7: { value: "0.5102", pending: false },
        score: "74.2",
        opportunity: "68.5",
        gates: [
          { gate: "g1_days", passed: true, observed: null, threshold: null },
          { gate: "g2_spend", passed: true, observed: null, threshold: null },
          { gate: "g3_installs", passed: true, observed: null, threshold: null },
          { gate: "g4_trust", passed: true, observed: null, threshold: null },
          { gate: "g5_stability", passed: true, observed: null, threshold: null },
        ],
        label: "winner",
        platform_only: false,
      });
    });

    it("sends the default sort, a bounded page size and the filters to data-core", async () => {
      await get(`/campaigns?${RANGE}&label=winner&q=BJ&platform=meta&cursor=abc`, bj);
      expect(core.queries[0]?.query).toEqual({
        app_ids: [BJ],
        os: null,
        platform_code: "meta",
        range: { from: "2026-11-13", to: "2026-12-12" },
        cohort_age: "d7",
        label: "winner",
        search: "BJ",
        sort: { field: "spend_usd", order: "desc" },
        cursor: "abc",
        limit: 50,
      });
    });

    it.each([
      ["spend", "spend_usd"],
      ["cpi", "cpi"],
      ["roas_d7", "roas"],
      ["score", "score"],
      ["name", "name"],
    ])("sorts by %s as %s in data-core", async (sort, field) => {
      await get(`/campaigns?${RANGE}&sort=${sort}&order=asc&limit=200`, bj);
      expect(core.queries[0]?.query).toMatchObject({ sort: { field, order: "asc" }, limit: 200 });
    });

    it.each(["sort=revenue", "order=up", "limit=0", "limit=201", "label=great", "platform=Meta!"])(
      "answers 400 for %s",
      async (extra) => {
        expect((await get(`/campaigns?${RANGE}&${extra}`, bj)).status).toBe(400);
      },
    );

    it("relays the next cursor", async () => {
      const original = core.campaignList.bind(core);
      core.campaignList = async (query) => ({ ...(await original(query)), next_cursor: "next-page" });
      const page = (await get(`/campaigns?${RANGE}`, bj)).body as Items<unknown>;
      expect(page.next_cursor).toBe("next-page");
    });
  });

  describe("campaign detail", () => {
    it("adds the Ad Account, formula weights and latest Recommendation to what data-core returns", async () => {
      const evaluation = detailExample.evaluation;
      if (evaluation === null) throw new Error("example has an evaluation");
      repository.weights.set(evaluation.formula_version_id, {
        rev: "0.30",
        acq: "0.20",
        conv: "0.15",
        ret: "0.15",
        stab: "0.10",
        trust: "0.10",
      });
      repository.recommendations.set(BJ_CAMPAIGN, {
        id: "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1",
        verdict: "hold",
        status: "shown",
      });
      const response = await get(`/campaigns/${BJ_CAMPAIGN}?from=2026-12-01&to=2026-12-12`, bj);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: BJ_CAMPAIGN,
        app_name: "Bubble Jam",
        ad_account_id: "ad-account-bj",
        external_id: "bj-ext",
        status: "ENABLED",
        spend: detailExample.totals.spend_usd,
        label: "winner",
        latest_recommendation: { verdict: "hold", status: "shown" },
        evaluation: {
          id: evaluation.evaluation_id,
          score: "74.2",
          opportunity: "68.5",
          score_breakdown: [
            { component: "rev", weight: "0.30", percentile: "80" },
            { component: "acq", weight: "0.20", percentile: "61.5" },
            { component: "conv", weight: "0.15", percentile: "70" },
            { component: "ret", weight: "0.15", percentile: null },
            { component: "stab", weight: "0.10", percentile: "55" },
            { component: "trust", weight: "0.10", percentile: "90" },
          ],
        },
      });
      const sent = core.queries[0];
      expect(sent?.endpoint).toBe("campaign-detail");
      expect(sent?.query).toEqual({
        app_ids: [BJ],
        campaign_id: BJ_CAMPAIGN,
        range: { from: "2026-12-01", to: "2026-12-12" },
        cohort_age: "d7",
      });
    });

    it("names the Gates the way the dashboard does and keeps the observed value and threshold", async () => {
      const body = (await get(`/campaigns/${BJ_CAMPAIGN}`, bj)).body as {
        evaluation: { gates: { gate: string; threshold: string }[] };
      };
      expect(body.evaluation.gates.map((gate) => gate.gate)).toEqual([
        "g1_days",
        "g2_spend",
        "g3_installs",
        "g4_trust",
        "g5_stability",
      ]);
      expect(body.evaluation.gates[0]?.threshold).toBe(detailExample.evaluation?.gates[0]?.threshold);
    });

    it("lists two velocity entries per trend day and a Cohort curve entry per age", async () => {
      const body = (await get(`/campaigns/${BJ_CAMPAIGN}`, bj)).body as {
        velocity: unknown[];
        cohort_curve: unknown[];
      };
      expect(body.velocity).toHaveLength(detailExample.trend.length * 2);
      expect(body.cohort_curve).toHaveLength(detailExample.cohort_curve.length);
    });

    it("defaults the range to the last 30 days ending today in UTC+7", async () => {
      await get(`/campaigns/${BJ_CAMPAIGN}`, bj);
      const range = (core.queries[0]?.query as { range: { from: string; to: string } }).range;
      expect(range.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000;
      expect(days).toBe(29);
    });

    it("answers 404 when data-core has no such Campaign for the user's Apps", async () => {
      core.data.details = [];
      const response = await get(`/campaigns/${BJ_CAMPAIGN}`, bj);
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ code: "CAMPAIGN_NOT_FOUND" });
    });

    it("answers 400 for a range with only one end", async () => {
      expect((await get(`/campaigns/${BJ_CAMPAIGN}?from=2026-12-01`, bj)).status).toBe(400);
    });

    it("returns a Campaign without an Evaluation with no Gates, no label and no Recommendation", async () => {
      const unevaluated = contractExample(
        "analytics-campaign-detail.v1",
        AnalyticsCampaignDetail,
        "AnalyticsCampaignDetail",
        "unevaluated",
      );
      core.data.details = [
        { ...unevaluated, campaign: { ...unevaluated.campaign, campaign_id: BJ_CAMPAIGN, app_id: BJ } },
      ];
      const body = (await get(`/campaigns/${BJ_CAMPAIGN}`, bj)).body;
      expect(body).toMatchObject({
        evaluation: null,
        gates: [],
        label: null,
        score: null,
        latest_recommendation: null,
      });
    });
  });

  describe("creatives", () => {
    it("maps a row and adds the media kind and Attributes from Postgres", async () => {
      repository.creatives.set(BJ_CREATIVE, {
        kind: "image",
        thumbnailUrl: null,
        attributes: [{ attribute: "hook_type", value: "question", source: "manual", confidence: "1.000" }],
      });
      const page = (await get(`/creatives?${RANGE}`, bj)).body as Items<Record<string, unknown>>;
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({
        id: BJ_CREATIVE,
        display_name: "BJ hook",
        kind: "image",
        platforms: [creativeExample.platform_code],
        spend: creativeExample.spend_usd,
        score: creativeExample.score,
        attributes: [{ attribute: "hook_type", value: "question", source: "manual", confidence: "1.000" }],
      });
    });

    it("sends the sort, the Attribute filter and the search to data-core", async () => {
      await get(
        `/creatives?${RANGE}&sort=hook_rate&order=desc&attribute=hook_type&attribute_value=question&q=hook`,
        bj,
      );
      expect(core.queries[0]?.query).toMatchObject({
        sort: { field: "hook_rate", order: "desc" },
        attributes: [{ attribute: "hook_type", value: "question" }],
        search: "hook",
      });
      await get(`/creatives?${RANGE}&sort=name`, bj);
      expect(core.queries[1]?.query).toMatchObject({ sort: { field: "display_name", order: "desc" }, attributes: [] });
    });

    it.each([
      ["an Attribute without a value", "attribute=hook_type"],
      ["a value without an Attribute", "attribute_value=question"],
      ["an Attribute that does not exist", "attribute=mood&attribute_value=happy"],
      ["a filter for missing Attributes, which contract v1 cannot express", "missing_attributes=true"],
    ])("answers 400 for %s", async (_name, extra) => {
      expect((await get(`/creatives?${RANGE}&${extra}`, bj)).status).toBe(400);
      expect(core.queries).toEqual([]);
    });

    it("accepts missing_attributes=false", async () => {
      expect((await get(`/creatives?${RANGE}&missing_attributes=false`, bj)).status).toBe(200);
    });
  });
  describe("daily and country reports", () => {
    it("relays a Campaign day by day with revenue and ROAS by stream under their public names", async () => {
      const response = await get(`/campaigns/${BJ_CAMPAIGN}/daily?${RANGE}`, bj);
      expect(response.status).toBe(200);
      expect(core.queries[0]).toEqual({
        endpoint: "daily-report",
        query: {
          app_ids: [BJ],
          level: "campaign",
          subject_id: BJ_CAMPAIGN,
          range: { from: "2026-11-13", to: "2026-12-12" },
        },
      });
      const body = response.body as {
        from: string;
        freshness: unknown;
        totals: unknown;
        days: unknown[];
        cohort_ages: unknown[];
      };
      const day = firstOf(dailyExample.days);
      expect(body.from).toBe(dailyExample.range.from);
      expect(body.freshness).toEqual(dailyExample.freshness);
      expect(body.days[0]).toMatchObject({
        date: day.date,
        spend: day.figures.spend_usd,
        hook_rate: day.figures.hook_rate,
        revenue_dn: day.figures.earned_dn,
        roas_dn: day.figures.roas_dn,
        dn_age: day.figures.dn_age,
      });
      expect(body.totals).toMatchObject({ revenue_d0: dailyExample.totals.earned_d0, dn_age: null });
      const reached = firstOf(dailyExample.cohort_ages);
      expect(body.cohort_ages).toEqual([
        { age: reached.age, install_days: reached.install_days, revenue: reached.earned },
      ]);
      expect(JSON.stringify(response.body)).not.toContain("earned_");
    });

    it("relays a Campaign by country, highest Spend first as data-core ranked it", async () => {
      const response = await get(`/campaigns/${BJ_CAMPAIGN}/countries`, bj);
      expect(response.status).toBe(200);
      expect(core.queries[0]?.endpoint).toBe("country-report");
      const body = response.body as { rows: { country_code: string; spend: unknown }[] };
      expect(body.rows.map((row) => row.country_code)).toEqual(countryExample.rows.map((row) => row.country_code));
      expect(body.rows[0]?.spend).toEqual(firstOf(countryExample.rows).figures.spend_usd);
    });

    it("asks for a Creative's days at the Creative level", async () => {
      expect((await get(`/creatives/${BJ_CREATIVE}/daily?${RANGE}`, bj)).status).toBe(200);
      expect(core.queries[0]?.query).toMatchObject({ level: "creative", subject_id: BJ_CREATIVE });
    });

    it("answers 404 without asking data-core for a Campaign or Creative of another App", async () => {
      const campaign = await get(`/campaigns/${SM_CAMPAIGN}/daily?${RANGE}`, bj);
      const countries = await get(`/campaigns/${SM_CAMPAIGN}/countries?${RANGE}`, bj);
      const creative = await get(`/creatives/${SM_CREATIVE}/daily?${RANGE}`, bj);
      expect(campaign.body).toEqual({ code: "CAMPAIGN_NOT_FOUND" });
      expect(countries.status).toBe(404);
      expect(creative.status).toBe(404);
      expect(creative.body).toEqual({ code: "CREATIVE_NOT_FOUND" });
      expect((await get("/creatives/not-a-uuid/daily", bj)).status).toBe(404);
      expect(core.queries).toEqual([]);
    });

    it("answers 404 when data-core has no report for the subject", async () => {
      delete core.data.dailyReport;
      expect((await get(`/campaigns/${BJ_CAMPAIGN}/daily`, bj)).status).toBe(404);
    });

    it("answers 400 for a range with only one end", async () => {
      expect((await get(`/campaigns/${BJ_CAMPAIGN}/daily?from=2026-11-13`, bj)).status).toBe(400);
    });
  });

  describe("creative row figures", () => {
    it("wraps the Ad Platform figures of a row and passes the Campaign count and run dates", async () => {
      const page = (await get(`/creatives?${RANGE}`, bj)).body as Items<Record<string, unknown>>;
      expect(page.items[0]).toMatchObject({
        impressions: { value: String(creativeExample.impressions), pending: false },
        ctr: creativeExample.ctr,
        cpm: creativeExample.cpm,
        platform_installs: creativeExample.platform_installs,
        platform_cpi: creativeExample.platform_cpi,
        campaign_count: creativeExample.campaign_count,
        first_delivery_date: creativeExample.first_delivery_date,
        last_delivery_date: creativeExample.last_delivery_date,
      });
    });
  });
});
