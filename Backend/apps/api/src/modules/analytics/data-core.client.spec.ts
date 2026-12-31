import { Logger } from "@nestjs/common";

import {
  AnalyticsAttributePerformance,
  AnalyticsAttributePerformanceQuery,
  AnalyticsCampaignDetail,
  AnalyticsCampaignDetailQuery,
  AnalyticsCampaignList,
  AnalyticsCampaignListQuery,
  AnalyticsCohortCurve,
  AnalyticsCohortCurveQuery,
  AnalyticsCreativeCost,
  AnalyticsCreativeCostQuery,
  AnalyticsCreativeList,
  AnalyticsCreativeListQuery,
  AnalyticsCreativeSummary,
  AnalyticsCreativeSummaryQuery,
  AnalyticsOverview,
  AnalyticsOverviewQuery,
  AnalyticsWinningPattern,
  AnalyticsWinningPatternQuery,
} from "./analytics.types";
import { HttpDataCoreAnalytics } from "./data-core.client";
import { contractExample } from "./testing/contract-examples";

const OPTIONS = { baseUrl: "http://data-core:8081", token: "internal-secret", timeoutMs: 500 };

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: () => Response | Promise<Response>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init: init ?? {} });
    return Promise.resolve(respond());
  };
  return { fetch: fn, calls };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const overviewQuery = contractExample("analytics-overview.v1", AnalyticsOverviewQuery, "AnalyticsOverviewQuery", "all");
const overview = contractExample("analytics-overview.v1", AnalyticsOverview, "AnalyticsOverview", "busy");

describe("HttpDataCoreAnalytics", () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  it("posts the query as JSON with the internal token and returns the parsed response", async () => {
    const { fetch: fetchFn, calls } = fakeFetch(() => json(overview));
    const client = new HttpDataCoreAnalytics(OPTIONS, fetchFn);

    await expect(client.overview(overviewQuery)).resolves.toEqual(overview);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://data-core:8081/internal/analytics/overview");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toMatchObject({
      "content-type": "application/json",
      authorization: "Bearer internal-secret",
    });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual(overviewQuery);
  });

  it("calls the endpoint of each analytics contract", async () => {
    const cases = [
      {
        path: "campaign-list",
        run: (c: HttpDataCoreAnalytics) =>
          c.campaignList(
            contractExample(
              "analytics-campaign-list.v1",
              AnalyticsCampaignListQuery,
              "AnalyticsCampaignListQuery",
              "sorted",
            ),
          ),
        body: contractExample("analytics-campaign-list.v1", AnalyticsCampaignList, "AnalyticsCampaignList", "page"),
      },
      {
        path: "campaign-detail",
        run: (c: HttpDataCoreAnalytics) =>
          c.campaignDetail(
            contractExample(
              "analytics-campaign-detail.v1",
              AnalyticsCampaignDetailQuery,
              "AnalyticsCampaignDetailQuery",
              "detail",
            ),
          ),
        body: contractExample(
          "analytics-campaign-detail.v1",
          AnalyticsCampaignDetail,
          "AnalyticsCampaignDetail",
          "evaluated",
        ),
      },
      {
        path: "creative-list",
        run: (c: HttpDataCoreAnalytics) =>
          c.creativeList(
            contractExample(
              "analytics-creative-list.v1",
              AnalyticsCreativeListQuery,
              "AnalyticsCreativeListQuery",
              "filtered",
            ),
          ),
        body: contractExample("analytics-creative-list.v1", AnalyticsCreativeList, "AnalyticsCreativeList", "page"),
      },
      {
        path: "creative-summary",
        run: (c: HttpDataCoreAnalytics) =>
          c.creativeSummary(
            contractExample(
              "analytics-creative-summary.v1",
              AnalyticsCreativeSummaryQuery,
              "AnalyticsCreativeSummaryQuery",
              "all",
            ),
          ),
        body: contractExample(
          "analytics-creative-summary.v1",
          AnalyticsCreativeSummary,
          "AnalyticsCreativeSummary",
          "busy",
        ),
      },
      {
        path: "cohort-curve",
        run: (c: HttpDataCoreAnalytics) =>
          c.cohortCurve(
            contractExample(
              "analytics-cohort-curve.v1",
              AnalyticsCohortCurveQuery,
              "AnalyticsCohortCurveQuery",
              "creative",
            ),
          ),
        body: contractExample("analytics-cohort-curve.v1", AnalyticsCohortCurve, "AnalyticsCohortCurve", "curve"),
      },
      {
        path: "attribute-performance",
        run: (c: HttpDataCoreAnalytics) =>
          c.attributePerformance(
            contractExample(
              "analytics-attribute-performance.v1",
              AnalyticsAttributePerformanceQuery,
              "AnalyticsAttributePerformanceQuery",
              "one_platform",
            ),
          ),
        body: contractExample(
          "analytics-attribute-performance.v1",
          AnalyticsAttributePerformance,
          "AnalyticsAttributePerformance",
          "one_platform",
        ),
      },
      {
        path: "winning-pattern",
        run: (c: HttpDataCoreAnalytics) =>
          c.winningPattern(
            contractExample(
              "analytics-winning-pattern.v1",
              AnalyticsWinningPatternQuery,
              "AnalyticsWinningPatternQuery",
              "roas",
            ),
          ),
        body: contractExample(
          "analytics-winning-pattern.v1",
          AnalyticsWinningPattern,
          "AnalyticsWinningPattern",
          "ready",
        ),
      },
      {
        path: "creative-cost",
        run: (c: HttpDataCoreAnalytics) =>
          c.creativeCost(
            contractExample(
              "analytics-creative-cost.v1",
              AnalyticsCreativeCostQuery,
              "AnalyticsCreativeCostQuery",
              "on_meta",
            ),
          ),
        body: contractExample("analytics-creative-cost.v1", AnalyticsCreativeCost, "AnalyticsCreativeCost", "compared"),
      },
    ];
    for (const item of cases) {
      const { fetch: fetchFn, calls } = fakeFetch(() => json(item.body));
      await expect(item.run(new HttpDataCoreAnalytics(OPTIONS, fetchFn))).resolves.toEqual(item.body);
      expect(calls[0]?.url).toBe(`http://data-core:8081/internal/analytics/${item.path}`);
    }
  });

  it("answers ANALYTICS_UNAVAILABLE when data-core is not configured", async () => {
    const { fetch: fetchFn, calls } = fakeFetch(() => json(overview));
    const client = new HttpDataCoreAnalytics({ ...OPTIONS, baseUrl: null }, fetchFn);
    await expect(client.overview(overviewQuery)).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["a network failure", () => Promise.reject(new TypeError("fetch failed"))],
    ["a 500", () => json({ error: "boom" }, 500)],
    ["a 401 from a wrong internal token", () => json({ error: "unauthorized" }, 401)],
    ["a 404 from an endpoint that does not exist", () => json({}, 404)],
    ["a body that is not JSON", () => new Response("<html>", { status: 200 })],
    ["a body that breaks the contract", () => json({ ...overview, kpis: { ...overview.kpis, cpi: 2.4 } })],
    ["a response of another schema version", () => json({ ...overview, schema_version: 2 })],
  ])("turns %s into 503 ANALYTICS_UNAVAILABLE", async (_label, respond) => {
    const { fetch: fetchFn } = fakeFetch(respond);
    const client = new HttpDataCoreAnalytics(OPTIONS, fetchFn);
    const error = await client.overview(overviewQuery).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 503 });
    expect((error as { getResponse(): unknown }).getResponse()).toEqual({ code: "ANALYTICS_UNAVAILABLE" });
  });

  it("gives up on a data-core that never answers", async () => {
    const hang = (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "TimeoutError"));
        });
      });
    const client = new HttpDataCoreAnalytics({ ...OPTIONS, timeoutMs: 20 }, hang);
    await expect(client.overview(overviewQuery)).rejects.toMatchObject({ status: 503 });
  });

  it("returns null for a Campaign that data-core does not know inside the App Scope", async () => {
    const { fetch: fetchFn } = fakeFetch(() => json({ error: "not_found" }, 404));
    const client = new HttpDataCoreAnalytics(OPTIONS, fetchFn);
    const query = contractExample(
      "analytics-campaign-detail.v1",
      AnalyticsCampaignDetailQuery,
      "AnalyticsCampaignDetailQuery",
      "detail",
    );
    await expect(client.campaignDetail(query)).resolves.toBeNull();
  });

  it("returns null for the Winning Pattern of an App outside the App Scope", async () => {
    const { fetch: fetchFn } = fakeFetch(() => json({ error: "not_found" }, 404));
    const client = new HttpDataCoreAnalytics(OPTIONS, fetchFn);
    const query = contractExample(
      "analytics-winning-pattern.v1",
      AnalyticsWinningPatternQuery,
      "AnalyticsWinningPatternQuery",
      "roas",
    );
    await expect(client.winningPattern(query)).resolves.toBeNull();
  });

  it("refuses to send a query that breaks the contract", async () => {
    const { fetch: fetchFn, calls } = fakeFetch(() => json(overview));
    const client = new HttpDataCoreAnalytics(OPTIONS, fetchFn);
    const tooMany = Array.from({ length: 1001 }, () => "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21");
    await expect(client.overview({ ...overviewQuery, app_ids: tooMany })).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(0);
  });
});
