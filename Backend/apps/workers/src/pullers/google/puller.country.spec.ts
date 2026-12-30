import { CUSTOMER, accountRecord, buildPuller, page, pullData, type AdsCall } from "./testing/fake-google";
import { IngestRaw } from "../../runtime/contract";

const COUNTRIES: Record<string, string> = { "2410": "KR", "2158": "TW" };

function row(campaign: string, criterion: string, targeting = true): Record<string, unknown> {
  return {
    campaign: { id: campaign },
    userLocationView: { countryCriterionId: criterion, targetingLocation: targeting },
    segments: { date: "2026-12-12" },
    metrics: { costMicros: "1000000", impressions: "10", clicks: "1" },
  };
}

function isNames(call: AdsCall): boolean {
  return call.query.includes("FROM geo_target_constant");
}

function answers(rows: readonly unknown[]): (call: AdsCall) => Response {
  return (call) => {
    if (!isNames(call)) return page(rows);
    const asked = Object.entries(COUNTRIES).filter(([id]) => call.query.includes(id));
    return page(asked.map(([id, countryCode]) => ({ geoTargetConstant: { id, countryCode } })));
  };
}

const data = (overrides: Record<string, unknown> = {}) => pullData({ kind: "delivery_country", ...overrides });

describe("Google by-country pull", () => {
  it("announces one day payload with the rows in a fixed order and the code of every country", async () => {
    const rows = [row("2", "2410"), row("1", "2158"), row("1", "2410"), row("1", "2410", false)];
    const { handler, harness, google } = buildPuller({ ads: answers(rows) });
    const result = await handler(data(), harness.context());

    expect(result).toMatchObject({ status: "published", kind: "delivery_country", granularity: "daily", rows: 4 });
    const message = IngestRaw.parse(harness.published[0]);
    expect(message).toMatchObject({
      source: "google",
      account_id: CUSTOMER,
      kind: "delivery_country",
      reporting_date: "2026-12-12",
      hours: [],
      hourly_unavailable: false,
    });
    const payload = harness.decodeObject(message.r2_key) as { results: unknown[]; countries: unknown };
    expect(payload.results).toEqual([rows[1], rows[3], rows[2], rows[0]]);
    expect(payload.countries).toEqual({ "2158": "TW", "2410": "KR" });
    expect(google.adsCalls[0]?.query).toContain("FROM user_location_view WHERE segments.date = '2026-12-12'");
  });

  it("marks hour 0 of the by-country Watermark pending", async () => {
    const { handler, harness, store } = buildPuller({ ads: answers([]) });
    await handler(data(), harness.context());
    expect(store.events).toEqual([
      {
        type: "pending",
        input: expect.objectContaining({
          kind: "delivery_country",
          reportingDate: "2026-12-12",
          hours: [0],
          hourlyUnavailable: false,
        }) as unknown,
      },
    ]);
  });

  it("asks for the name of a country once, and not at all for a day without delivery", async () => {
    let rows = [row("1", "2410")];
    const { handler, harness, google } = buildPuller({ ads: (call) => answers(rows)(call) });
    await handler(data(), harness.context());
    await handler(data(), harness.context());
    expect(google.adsCalls.filter(isNames)).toHaveLength(1);
    rows = [row("1", "2410"), row("1", "2158")];
    await handler(data(), harness.context());
    const asked = google.adsCalls.filter(isNames);
    expect(asked).toHaveLength(2);
    expect(asked[1]?.query).toContain("IN (2158)");

    const empty = buildPuller({ ads: answers([]) });
    await expect(empty.handler(data(), empty.harness.context())).resolves.toMatchObject({ status: "published" });
    expect(empty.google.adsCalls.filter(isNames)).toHaveLength(0);
  });

  it("leaves a country Google cannot name out of the names and keeps its row", async () => {
    const { handler, harness } = buildPuller({ ads: answers([row("1", "2999")]) });
    await handler(data(), harness.context());
    const payload = harness.decodeObject(IngestRaw.parse(harness.published[0]).r2_key);
    expect(payload).toMatchObject({ results: [row("1", "2999")], countries: {} });
  });

  it("does not pull a day that has not started on the clock of the Ad Account", async () => {
    const { handler, harness, google, store } = buildPuller({
      ads: answers([]),
      nowIso: "2026-12-12T01:00:00Z",
      account: accountRecord({ timezone: "America/Los_Angeles" }),
    });
    await expect(handler(data(), harness.context())).resolves.toEqual({ status: "skipped", reason: "nothing_to_pull" });
    expect(google.adsCalls).toHaveLength(0);
    expect(store.events).toEqual([]);
  });

  it("stops on a row without its campaign instead of dropping its Spend", async () => {
    const broken = { ...row("1", "2410"), campaign: {} };
    const { handler, harness } = buildPuller({ ads: answers([broken]) });
    await expect(handler(data(), harness.context())).rejects.toThrow("google delivery row 0");
    expect(harness.published).toHaveLength(0);
  });
});

describe("Google by-country pull over several days", () => {
  it("reads every day with one query and keeps the countries of each day apart", async () => {
    const on = (date: string, criterion: string) => ({ ...row("1", criterion), segments: { date } });
    const rows = [on("2026-12-11", "2410"), on("2026-12-09", "2158")];
    const { handler, harness, google } = buildPuller({ ads: answers(rows) });
    const result = await handler(data({ date: "2026-12-11", dateFrom: "2026-12-09" }), harness.context());

    expect(result).toMatchObject({ status: "published", rows: 2, pages: 2 });
    expect(google.adsCalls).toHaveLength(2);
    expect(google.adsCalls[0]?.query).toContain("WHERE segments.date BETWEEN '2026-12-09' AND '2026-12-11'");
    const read = harness.published.map((raw) => {
      const message = IngestRaw.parse(raw);
      const payload = harness.decodeObject(message.r2_key) as { results: unknown[]; countries: unknown };
      return [message.reporting_date, payload.results, payload.countries];
    });
    expect(read).toEqual([
      ["2026-12-11", [rows[0]], { "2410": "KR" }],
      ["2026-12-10", [], {}],
      ["2026-12-09", [rows[1]], { "2158": "TW" }],
    ]);
  });
});
