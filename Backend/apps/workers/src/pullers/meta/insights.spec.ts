import { UpstreamError } from "@adintel/platform-clients";

import { ATOMIC_INSIGHT_FIELDS, HOURLY_BREAKDOWN, isRatioField } from "./fields";
import { fetchDeliveryCountryPayload, fetchDeliveryPayload } from "./insights";
import { CREDENTIAL, chunk, fakeGraph, goldenInsights, graphClient } from "./testing/fake-graph";

const ACCOUNT = "act_9900000011001";
const hourlyPlan = { hourly: true, range: { since: "2026-12-12", until: "2026-12-13" }, hours: [0, 1, 2] };
const dailyPlan = { hourly: false, range: { since: "2026-07-01", until: "2026-07-01" }, hours: [] };

async function pull(pages: ReturnType<typeof chunk<Record<string, unknown>>>, plan = hourlyPlan, maxPages = 10) {
  const graph = fakeGraph({ insights: pages });
  const result = await fetchDeliveryPayload(graphClient(graph), {
    accountId: ACCOUNT,
    plan,
    params: { pageLimit: 2, maxPages },
    credential: CREDENTIAL,
  });
  return { graph, result };
}

describe("fetchDeliveryPayload", () => {
  it("walks every page of a multi page insights response and keeps every row", async () => {
    const golden = goldenInsights();
    const { graph, result } = await pull(chunk(golden.data, 1));
    expect(graph.calls).toHaveLength(4);
    expect(result.rowCount).toBe(4);
    expect(result.payload).toEqual({ data: golden.data, paging: {} });
  });

  it("follows the cursor of each page and not the url Meta gives as next", async () => {
    const { graph } = await pull(chunk(goldenInsights().data, 2));
    expect(graph.calls.map((call) => call.params.get("after"))).toEqual([null, "cursor_1"]);
  });

  it("sends the hourly breakdown, the ad level and the account local time range", async () => {
    const { graph } = await pull(chunk(goldenInsights().data, 4), hourlyPlan);
    const params = graph.calls[0]?.params;
    expect(graph.calls[0]?.edge).toBe("insights");
    expect(params?.get("level")).toBe("ad");
    expect(params?.get("breakdowns")).toBe(HOURLY_BREAKDOWN);
    expect(params?.get("time_increment")).toBe("1");
    expect(JSON.parse(params?.get("time_range") ?? "null")).toEqual({ since: "2026-12-12", until: "2026-12-13" });
    expect(JSON.parse(params?.get("action_attribution_windows") ?? "null")).toEqual(["7d_click", "1d_view"]);
    expect(params?.get("limit")).toBe("2");
  });

  it("adds the act_ prefix to a bare Ad Account id and keeps one that has it", async () => {
    const paths: string[] = [];
    for (const accountId of ["9900000011001", ACCOUNT]) {
      const graph = fakeGraph({ insights: [[]] });
      await fetchDeliveryPayload(graphClient(graph), {
        accountId,
        plan: hourlyPlan,
        params: { pageLimit: 2, maxPages: 3 },
        credential: CREDENTIAL,
      });
      paths.push(graph.calls[0]?.path ?? "");
    }
    expect(paths.map((path) => path.split("/").slice(-2).join("/"))).toEqual([
      "act_9900000011001/insights",
      "act_9900000011001/insights",
    ]);
  });

  it("asks only for atomic numbers and never for a rate", async () => {
    const { graph } = await pull(chunk(goldenInsights().data, 4));
    const fields = (graph.calls[0]?.params.get("fields") ?? "").split(",");
    expect(fields.length).toBeGreaterThan(5);
    for (const field of fields) {
      expect(isRatioField(field)).toBe(false);
      expect(ATOMIC_INSIGHT_FIELDS.has(field)).toBe(true);
    }
    expect(fields).not.toContain("reach");
  });

  it("pulls a day without the hour breakdown and with reach when the plan is daily", async () => {
    const { graph } = await pull(chunk(goldenInsights().data, 4), dailyPlan);
    const params = graph.calls[0]?.params;
    expect(params?.has("breakdowns")).toBe(false);
    expect(JSON.parse(params?.get("time_range") ?? "null")).toEqual({ since: "2026-07-01", until: "2026-07-01" });
    expect((params?.get("fields") ?? "").split(",")).toContain("reach");
  });

  it("orders rows by day, hour and ad so that the same data always hashes the same", async () => {
    const [first, second, third, fourth] = goldenInsights().data;
    const shuffled = [fourth, second, first, third] as Record<string, unknown>[];
    const { result } = await pull(chunk(shuffled, 2));
    expect(result.payload.data).toEqual([first, second, third, fourth]);
  });

  it("keeps the last copy of a row Meta listed on two pages, so the payload has one row per ad and hour", async () => {
    const [first, second, third] = goldenInsights().data as Record<string, unknown>[];
    const later = { ...second, spend: "99.00" };
    const { result } = await pull(chunk([first, second, later, third] as Record<string, unknown>[], 2));
    expect(result.rowCount).toBe(3);
    expect(result.payload.data).toEqual([first, later, third]);
  });

  it("fails instead of cutting the data when Meta still has pages after the cap", async () => {
    await expect(pull(chunk(goldenInsights().data, 1), hourlyPlan, 2)).rejects.toBeInstanceOf(UpstreamError);
  });

  it("returns an empty payload for an Ad Account with no delivery", async () => {
    const { result } = await pull([[]]);
    expect(result).toEqual({ rowCount: 0, payload: { data: [], paging: {} } });
  });
});

describe("fetchDeliveryCountryPayload", () => {
  async function pullCountry(rows: Record<string, unknown>[]) {
    const graph = fakeGraph({ insights: chunk(rows, 2) });
    const result = await fetchDeliveryCountryPayload(graphClient(graph), {
      accountId: ACCOUNT,
      date: "2026-12-12",
      params: { pageLimit: 2, maxPages: 10 },
      credential: CREDENTIAL,
    });
    return { graph, result };
  }

  it("asks for one day by country at the ad level, never with the hour breakdown", async () => {
    const { graph } = await pullCountry(goldenInsights().data);
    const params = graph.calls[0]?.params;
    expect(params?.get("level")).toBe("ad");
    expect(params?.get("breakdowns")).toBe("country");
    expect(params?.get("breakdowns")).not.toContain(HOURLY_BREAKDOWN);
    expect(params?.get("time_increment")).toBe("1");
    expect(JSON.parse(params?.get("time_range") ?? "null")).toEqual({ since: "2026-12-12", until: "2026-12-12" });
    expect(JSON.parse(params?.get("action_attribution_windows") ?? "null")).toEqual(["7d_click", "1d_view"]);
  });

  it("asks only for atomic numbers, without reach", async () => {
    const { graph } = await pullCountry(goldenInsights().data);
    const fields = (graph.calls[0]?.params.get("fields") ?? "").split(",");
    for (const field of fields) {
      expect(isRatioField(field)).toBe(false);
      expect(ATOMIC_INSIGHT_FIELDS.has(field)).toBe(true);
    }
    expect(fields).not.toContain("reach");
  });

  it("orders rows by day, country and ad", async () => {
    const row = (ad: string, country: string) => ({ date_start: "2026-12-12", ad_id: ad, country });
    const { result } = await pullCountry([row("2", "US"), row("1", "VN"), row("1", "US")]);
    expect(result.payload.data).toEqual([row("1", "US"), row("2", "US"), row("1", "VN")]);
  });

  it("keeps one row per ad, country and day when Meta lists one twice", async () => {
    const row = (ad: string, country: string, spend: string) => ({
      date_start: "2026-12-12",
      ad_id: ad,
      country,
      spend,
    });
    const { result } = await pullCountry([row("1", "CG", "1.00"), row("2", "US", "2.00"), row("1", "CG", "1.50")]);
    expect(result.payload.data).toEqual([row("1", "CG", "1.50"), row("2", "US", "2.00")]);
  });
});
