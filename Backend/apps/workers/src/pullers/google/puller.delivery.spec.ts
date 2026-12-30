import { DEFAULT_HOURLY_RETENTION_DAYS } from "./delivery";
import {
  ADS_ROOT,
  CUSTOMER,
  MCC,
  accountRecord,
  buildPuller,
  credentialRecord,
  page,
  pullData,
  readSearchFixture,
  type SearchRow,
  type AdsCall,
} from "./testing/fake-google";
import { IngestRaw } from "../../runtime/contract";

const fixture = readSearchFixture();

function row(date: string, hour: number, ad = "9900000023001"): SearchRow {
  return {
    campaign: { id: "9900000022001" },
    adGroupAd: { ad: { id: ad } },
    segments: { date, hour },
    metrics: { costMicros: "1000000", impressions: "10", clicks: "1" },
  };
}

function hoursUpTo(last: number): number[] {
  return Array.from({ length: last + 1 }, (_, hour) => hour);
}

describe("Google delivery pull from the golden fixture", () => {
  it("stores the raw rows on R2 and announces them on ingest.raw with the contract shape", async () => {
    const { handler, harness, google } = buildPuller({ ads: () => page(fixture.results) });
    const result = await handler(pullData(), harness.context());

    expect(result).toMatchObject({ status: "published", kind: "delivery", tier: "hot", rows: 5, pages: 1 });
    expect(harness.published).toHaveLength(1);
    const message = IngestRaw.parse(harness.published[0]);
    expect(message).toMatchObject({
      schema_version: 1,
      source: "google",
      account_id: CUSTOMER,
      kind: "delivery",
      reporting_date: "2026-12-12",
      hours: hoursUpTo(19),
      hourly_unavailable: false,
      fx_provisional: false,
      fetched_at: "2026-12-12T13:31:00.000Z",
    });
    expect(message.r2_key).toBe(`raw/google/2026-12-12/${CUSTOMER}_${message.sha256}.json.zst`);
    expect(harness.objects.objects.has(message.r2_key)).toBe(true);
    const payload = harness.decodeObject(message.r2_key) as { results: unknown[]; pull: unknown };
    expect(payload.results).toEqual(fixture.results);
    expect(payload.pull).toMatchObject({ reporting_date: "2026-12-12", granularity: "hourly", hours: hoursUpTo(19) });
    expect(google.adsCalls).toHaveLength(1);
  });

  it("calls the customer with the MCC as login-customer-id and a bearer token", async () => {
    const account = accountRecord({ credential: credentialRecord({ meta: { login_customer_id: "783-784-3880" } }) });
    const { handler, harness, google } = buildPuller({ ads: () => page([]), account });
    await handler(pullData(), harness.context());

    const call = google.adsCalls[0];
    expect(call?.url).toBe(`${ADS_ROOT}/v24/customers/${CUSTOMER}/googleAds:search`);
    expect(call?.headers).toMatchObject({ "login-customer-id": MCC, Authorization: "Bearer access-1" });
  });

  it("skips the second pull of identical data and publishes nothing new", async () => {
    const { handler, harness } = buildPuller({ ads: () => page(fixture.results) });
    const first = await handler(pullData(), harness.context());
    const second = await handler(pullData(), harness.context());

    expect(first.status).toBe("published");
    expect(second).toMatchObject({ status: "unchanged" });
    expect(harness.published).toHaveLength(1);
    expect(harness.objects.puts).toBe(1);
  });

  it("publishes again when more hours have ended even though no row changed", async () => {
    const early = buildPuller({ ads: () => page(fixture.results), nowIso: "2026-12-12T13:30:00Z" });
    const late = buildPuller({ ads: () => page(fixture.results), nowIso: "2026-12-12T14:30:00Z" });
    await early.handler(pullData(), early.harness.context());
    await late.handler(pullData(), late.harness.context());

    const first = IngestRaw.parse(early.harness.published[0]);
    const second = IngestRaw.parse(late.harness.published[0]);
    expect(second.hours).toEqual(hoursUpTo(20));
    expect(second.sha256).not.toBe(first.sha256);
  });
});

describe("Google delivery pagination", () => {
  const rows = [
    row("2026-12-12", 3, "a1"),
    row("2026-12-12", 1, "a2"),
    row("2026-12-12", 2, "a3"),
    row("2026-12-12", 0, "a4"),
  ];

  function pagedAds(): (call: AdsCall) => Response {
    return (call) => {
      if (call.pageToken === undefined) {
        return page(rows.slice(0, 2), "p2");
      }
      return call.pageToken === "p2" ? page(rows.slice(2, 3), "p3") : page(rows.slice(3));
    };
  }

  it("follows every nextPageToken and keeps every row, in a fixed order", async () => {
    const { handler, harness, google } = buildPuller({ ads: pagedAds() });
    const result = await handler(pullData(), harness.context());

    expect(google.adsCalls.map((call) => call.pageToken)).toEqual([undefined, "p2", "p3"]);
    expect(result).toMatchObject({ status: "published", rows: 4, pages: 3 });
    const message = IngestRaw.parse(harness.published[0]);
    const payload = harness.decodeObject(message.r2_key) as { results: SearchRow[] };
    expect(payload.results.map((entry) => entry.segments.hour)).toEqual([0, 1, 2, 3]);
  });

  it("takes one token per request so the Ad Account bucket sees every page", async () => {
    const { handler, harness } = buildPuller({ ads: pagedAds() });
    await handler(pullData(), harness.context());
    expect(harness.tokensTaken()).toBe(3);
  });

  it("hashes the same data to the same payload whatever order the pages arrive in", async () => {
    const forward = buildPuller({ ads: pagedAds() });
    const reversed = buildPuller({
      ads: (call) =>
        call.pageToken === undefined ? page([...rows].reverse().slice(0, 3), "q") : page([...rows].reverse().slice(3)),
    });
    await forward.handler(pullData(), forward.harness.context());
    await reversed.handler(pullData(), reversed.harness.context());
    expect(forward.harness.published[0]?.sha256).toBe(reversed.harness.published[0]?.sha256);
  });

  it("fails instead of returning a cut result when Google never stops paging", async () => {
    const { handler, harness } = buildPuller({ ads: () => page([row("2026-12-12", 0)], "again") });
    await expect(handler(pullData(), harness.context())).rejects.toMatchObject({ name: "GooglePlatformError" });
    expect(harness.published).toHaveLength(0);
  });
});

describe("Google delivery watermarks and atomic metrics", () => {
  it("writes pending watermarks for the pulled hours before the first request", async () => {
    const order: string[] = [];
    const { handler, harness, store } = buildPuller({
      ads: () => {
        order.push("search");
        return page([]);
      },
    });
    const original = store.markPending.bind(store);
    store.markPending = (input) => {
      order.push("pending");
      return original(input);
    };
    await handler(pullData(), harness.context());

    expect(order).toEqual(["pending", "search"]);
    expect(store.events[0]).toEqual({
      type: "pending",
      input: {
        adAccountId: "22222222-2222-4222-8222-222222222222",
        reportingDate: "2026-12-12",
        hours: hoursUpTo(19),
        kind: "delivery",
        fxProvisional: false,
        hourlyUnavailable: false,
      },
    });
  });

  it("keeps the watermark pending and publishes nothing when the pull fails", async () => {
    const { handler, harness, store } = buildPuller({ ads: () => new Response("{}", { status: 503 }) });
    await expect(handler(pullData(), harness.context())).rejects.toThrow();
    expect(store.events.map((event) => event.type)).toEqual(["pending"]);
    expect(harness.published).toHaveLength(0);
  });

  it("marks the message and the watermark provisional when a non USD account has no official rate yet", async () => {
    const account = accountRecord({ currency: "VND" });
    const { handler, harness, store } = buildPuller({ ads: () => page([]), account });
    await handler(pullData(), harness.context());
    expect(harness.published[0]?.fx_provisional).toBe(true);
    expect(store.events[0]).toMatchObject({ type: "pending", input: { fxProvisional: true } });

    store.officialFx.add("VND|2026-12-12");
    const next = buildPuller({ ads: () => page([row("2026-12-12", 0)]), account });
    next.store.officialFx.add("VND|2026-12-12");
    await next.handler(pullData(), next.harness.context());
    expect(next.harness.published[0]?.fx_provisional).toBe(false);
  });

  it("asks only for counts and micros, never for a ratio the platform computes", async () => {
    const { handler, harness, google } = buildPuller({ ads: () => page([]) });
    await handler(pullData(), harness.context());
    const query = google.adsCalls[0]?.query ?? "";
    const metrics = [...query.matchAll(/metrics\.([a-z_]+)/g)].map((match) => match[1]);
    expect(metrics.sort()).toEqual(["clicks", "cost_micros", "impressions"]);
  });
});

describe("Google delivery by Lookback Tier", () => {
  it("pulls the hours that have ended for a Hot day", async () => {
    const { handler, harness, google } = buildPuller({ nowIso: "2026-12-12T03:10:00Z" });
    const result = await handler(pullData(), harness.context());
    expect(result).toMatchObject({ tier: "hot", hours: hoursUpTo(9) });
    expect(google.adsCalls[0]?.query).toContain("segments.date BETWEEN '2026-12-12' AND '2026-12-12'");
  });

  it("pulls today as one day, without segments.hour, when Google has no hour at the ad level", async () => {
    const { handler, harness, google, store } = buildPuller({
      nowIso: "2026-12-12T03:10:00Z",
      hourlyRetentionDays: DEFAULT_HOURLY_RETENTION_DAYS,
    });
    const result = await handler(pullData(), harness.context());
    expect(result).toMatchObject({ tier: "hot", granularity: "daily", hours: [0] });
    expect(google.adsCalls[0]?.query).not.toContain("segments.hour");
    expect(google.adsCalls[0]?.query).toContain("segments.date = '2026-12-12'");
    expect(store.events[0]).toMatchObject({ input: { hours: [0], hourlyUnavailable: true } });
  });

  it("keeps the last day of the first week on Hot", async () => {
    const { handler, harness } = buildPuller({ nowIso: "2026-12-12T13:30:00Z" });
    const result = await handler(pullData({ date: "2026-12-05" }), harness.context());
    expect(result).toMatchObject({ tier: "hot", hours: hoursUpTo(23) });
  });

  it("pulls the whole day for a Stabilization day", async () => {
    const { handler, harness } = buildPuller({ nowIso: "2026-12-12T13:30:00Z" });
    const result = await handler(pullData({ date: "2026-12-04" }), harness.context({ queue: "delivery-stabilize" }));
    expect(result).toMatchObject({ tier: "stabilization", hours: hoursUpTo(23) });
  });

  it("pulls a backfill day per hour while Google still keeps hourly data", async () => {
    const { handler, harness, store } = buildPuller({ hourlyRetentionDays: 60 });
    const result = await handler(pullData({ date: "2026-11-01" }), harness.context({ queue: "backfill" }));
    expect(result).toMatchObject({ tier: "backfill", granularity: "hourly", hours: hoursUpTo(23) });
    expect(harness.published[0]?.hourly_unavailable).toBe(false);
    expect(store.events[0]).toMatchObject({ input: { hourlyUnavailable: false } });
  });

  it("pulls an older backfill day as one day on hour 0 and flags it hourly_unavailable", async () => {
    const { handler, harness, google, store } = buildPuller({ hourlyRetentionDays: 30 });
    const result = await handler(pullData({ date: "2026-10-01" }), harness.context({ queue: "backfill" }));

    expect(result).toMatchObject({ tier: "backfill", granularity: "daily", hours: [0] });
    const query = google.adsCalls[0]?.query ?? "";
    expect(query).toContain("segments.date = '2026-10-01'");
    expect(query).not.toContain("segments.hour");
    expect(harness.published[0]).toMatchObject({ hours: [], hourly_unavailable: true, reporting_date: "2026-10-01" });
    expect(store.events[0]).toMatchObject({ input: { hours: [0], hourlyUnavailable: true } });
  });

  it("keeps day rows of the pulled date only when the day is pulled as one", async () => {
    const day = { ...row("2026-10-01", 0), segments: { date: "2026-10-01" } };
    const other = { ...row("2026-10-02", 0), segments: { date: "2026-10-02" } };
    const { handler, harness } = buildPuller({ ads: () => page([day, other]) });
    await handler(pullData({ date: "2026-10-01" }), harness.context({ queue: "backfill" }));
    const message = IngestRaw.parse(harness.published[0]);
    expect((harness.decodeObject(message.r2_key) as { results: unknown[] }).results).toEqual([day]);
  });

  it("pulls only the hours a gap recovery job asks for", async () => {
    const { handler, harness } = buildPuller({ ads: () => page([row("2026-12-12", 2), row("2026-12-12", 3)]) });
    const result = await handler(pullData({ hours: [3, 22] }), harness.context());
    expect(result).toMatchObject({ hours: [3], rows: 1 });
    expect(harness.published[0]?.hours).toEqual([3]);
  });

  it("does nothing for a day that has not started or whose hours have not ended", async () => {
    const { handler, harness, google, store } = buildPuller({ nowIso: "2026-12-12T17:10:00Z" });
    const future = await handler(pullData({ date: "2026-12-14" }), harness.context());
    const justStarted = await handler(pullData({ date: "2026-12-13" }), harness.context());
    expect(future).toEqual({ status: "skipped", reason: "nothing_to_pull" });
    expect(justStarted).toEqual({ status: "skipped", reason: "nothing_to_pull" });
    expect(google.adsCalls).toHaveLength(0);
    expect(store.events).toHaveLength(0);
  });
});

describe("Google delivery for an Ad Account in another time zone", () => {
  const losAngeles = accountRecord({ timezone: "America/Los_Angeles" });

  it("asks for both local dates and keeps only the rows of the Reporting Date", async () => {
    const evening = row("2026-12-11", 9, "late");
    const beforeDay = row("2026-12-11", 8, "early");
    const morning = row("2026-12-12", 8, "last");
    const afterDay = row("2026-12-12", 9, "next");
    const { handler, harness, google } = buildPuller({
      ads: () => page([afterDay, morning, beforeDay, evening]),
      account: losAngeles,
      nowIso: "2026-12-13T01:00:00Z",
    });
    const result = await handler(pullData(), harness.context());

    expect(google.adsCalls[0]?.query).toContain("segments.date BETWEEN '2026-12-11' AND '2026-12-12'");
    expect(result).toMatchObject({ hours: hoursUpTo(23), rows: 2 });
    const message = IngestRaw.parse(harness.published[0]);
    const kept = (harness.decodeObject(message.r2_key) as { results: SearchRow[] }).results;
    expect(kept.map((entry) => entry.adGroupAd.ad.id)).toEqual(["late", "last"]);
  });

  it("rejects a row that has no hour in an hourly pull", async () => {
    const { handler, harness } = buildPuller({
      ads: () => page([{ ...row("2026-12-12", 1), segments: { date: "2026-12-12" } }]),
    });
    await expect(handler(pullData(), harness.context())).rejects.toMatchObject({ name: "UnrecoverableError" });
    expect(harness.published).toHaveLength(0);
  });
});

describe("Google delivery over several days", () => {
  const daily = (date: string, ad: string): Record<string, unknown> => {
    const { segments, ...rest } = row(date, 0, ad);
    return { ...rest, segments: { date: segments.date } };
  };
  const range = { date: "2026-12-11", dateFrom: "2026-12-08" };
  const byDay = { hourlyRetentionDays: DEFAULT_HOURLY_RETENTION_DAYS };

  it("reads every day with one query and announces each on its own, also a day without delivery", async () => {
    const rows = [daily("2026-12-10", "a1"), daily("2026-12-11", "a2"), daily("2026-12-08", "a3")];
    const { handler, harness, google, store } = buildPuller({ ...byDay, ads: () => page(rows) });
    const result = await handler(pullData(range), harness.context());

    expect(result).toMatchObject({ status: "published", tier: "hot", granularity: "daily", rows: 3, pages: 1 });
    expect(google.adsCalls.map((call) => call.query)).toEqual([
      expect.stringContaining("WHERE segments.date BETWEEN '2026-12-08' AND '2026-12-11'"),
    ]);
    expect(harness.operations()).toBe(1);
    const read = harness.published.map((raw) => {
      const message = IngestRaw.parse(raw);
      expect(message).toMatchObject({ kind: "delivery", hours: [], hourly_unavailable: true });
      return [message.reporting_date, (harness.decodeObject(message.r2_key) as { results: unknown[] }).results];
    });
    expect(read).toEqual([
      ["2026-12-11", [rows[1]]],
      ["2026-12-10", [rows[0]]],
      ["2026-12-09", []],
      ["2026-12-08", [rows[2]]],
    ]);
    const pending = store.events.flatMap((event) => (event.type === "pending" ? [event.input.reportingDate] : []));
    expect(pending).toEqual(["2026-12-11", "2026-12-10", "2026-12-09", "2026-12-08"]);
  });

  it("costs one operation however many pages the answer has", async () => {
    const { handler, harness } = buildPuller({
      ...byDay,
      ads: (call) =>
        call.pageToken === undefined ? page([daily("2026-12-11", "a1")], "p2") : page([daily("2026-12-08", "a2")]),
    });
    await expect(handler(pullData(range), harness.context())).resolves.toMatchObject({ rows: 2, pages: 2 });
    expect([harness.tokensTaken(), harness.operations()]).toEqual([2, 1]);
  });

  it.each(["2026-12-12", "2026-10-01"])("refuses a range from %s to 2026-12-11", async (dateFrom) => {
    const { handler, harness, google } = buildPuller(byDay);
    await expect(handler(pullData({ ...range, dateFrom }), harness.context())).rejects.toThrow("not a range of days");
    expect(google.adsCalls).toHaveLength(0);
  });
});
