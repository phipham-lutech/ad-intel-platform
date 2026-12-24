import { collectDelivery, type DeliveryBatch } from "./delivery";
import { createReader } from "./reader";
import { CAMPAIGN_REPORT, fakeTiktok, fixture, paged, success, type FakeRoute } from "./testing/fake-tiktok";

const ADVERTISER = "9900000111001";
const ALL_HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function reader(route: FakeRoute, campaigns: FakeRoute = () => success({ list: [] })) {
  const { fetch, calls } = fakeTiktok({ "report/integrated/get/": route, [CAMPAIGN_REPORT]: campaigns });
  return { read: createReader({ fetch }, "demo_token", () => Promise.resolve()), calls };
}

interface ReportItem {
  dimensions: { ad_id: string; stat_time_hour: string };
  metrics: Record<string, string>;
}

function listOf(batch: DeliveryBatch): ReportItem[] {
  return (JSON.parse(batch.payload) as { data: { list: ReportItem[] } }).data.list;
}

function batchAt(batches: DeliveryBatch[], index: number): DeliveryBatch {
  const batch = batches[index];
  if (!batch) {
    throw new Error(`no batch at ${String(index)}`);
  }
  return batch;
}

function row(adId: string, stamp: string, spend: string): Record<string, unknown> {
  return {
    dimensions: { ad_id: adId, stat_time_hour: stamp },
    metrics: { campaign_id: "9900000112001", spend, impressions: "10", clicks: "1", currency: "VND" },
  };
}

function labelOf(item: Record<string, unknown>): string {
  const { dimensions } = item as { dimensions: Record<string, string> };
  return dimensions.stat_time_hour ?? dimensions.stat_time_day ?? "";
}

// Like the platform, answer only with the rows of the requested local date.
function singlePage(rows: Record<string, unknown>[]): FakeRoute {
  return (call) =>
    success({
      list: rows.filter((item) => labelOf(item).startsWith(call.query.get("start_date") ?? "")),
      page_info: { page: 1, total_page: 1 },
    });
}

const hourly = {
  advertiserId: ADVERTISER,
  timezone: "Asia/Ho_Chi_Minh",
  reportingDate: "2026-12-12",
  granularity: "hourly",
  hours: ALL_HOURS,
  maxRowsPerPayload: 100_000,
} as const;

describe("collectDelivery", () => {
  it("changes the payload when more hours have ended though no row changed", async () => {
    const empty = singlePage([]);
    const early = await collectDelivery(reader(empty).read, { ...hourly, hours: ALL_HOURS.slice(0, 17) });
    const later = await collectDelivery(reader(empty).read, { ...hourly, hours: ALL_HOURS.slice(0, 19) });
    expect(batchAt(early, 0).payload).not.toBe(batchAt(later, 0).payload);
    expect(JSON.parse(batchAt(later, 0).payload)).toMatchObject({
      pull: { reporting_date: "2026-12-12", hours: ALL_HOURS.slice(0, 19) },
    });
    const same = await collectDelivery(reader(empty).read, { ...hourly, hours: ALL_HOURS.slice(0, 19) });
    expect(batchAt(same, 0).payload).toBe(batchAt(later, 0).payload);
  });

  it("reads every page of a multi page report and keeps all rows", async () => {
    const { read, calls } = reader(
      paged([fixture("report-page-1.json"), fixture("report-page-2.json"), fixture("report-page-3.json")]),
    );
    const batches = await collectDelivery(read, hourly);
    expect(calls.map((call) => call.query.get("page"))).toEqual(["1", "2", "3", "1"]);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.rowCount).toBe(5);
    const rows = listOf(batchAt(batches, 0));
    expect(rows.map((item) => `${item.dimensions.ad_id}@${item.dimensions.stat_time_hour}`)).toEqual([
      "9900000113001@2026-12-12 09:00:00",
      "9900000113002@2026-12-12 09:00:00",
      "9900000113001@2026-12-12 10:00:00",
      "9900000113002@2026-12-12 10:00:00",
      "9900000113001@2026-12-12 11:00:00",
    ]);
  });

  it("emits the platform report envelope with atomic values only", async () => {
    const { read } = reader(paged([fixture("report-page-1.json")]));
    const batch = batchAt(await collectDelivery(read, hourly), 0);
    const body = JSON.parse(batch.payload) as Record<string, unknown>;
    expect(body).toMatchObject({ code: 0, message: "OK", data: { page_info: { page: 1, total_page: 1 } } });
    expect(JSON.stringify(body)).not.toMatch(/request_id/);
    const first = listOf(batch)[0];
    expect(Object.keys(first?.metrics ?? {}).sort()).toEqual(
      ["campaign_id", "clicks", "currency", "impressions", "spend", "video_play_actions", "video_watched_2s"].sort(),
    );
  });

  it("produces the same payload when the platform returns the rows in another order", async () => {
    const forward = [row("2", "2026-12-12 09:00:00", "5"), row("1", "2026-12-12 10:00:00", "6")];
    const first = await collectDelivery(reader(singlePage(forward)).read, hourly);
    const second = await collectDelivery(reader(singlePage([...forward].reverse())).read, hourly);
    expect(first[0]?.payload).toBe(second[0]?.payload);
  });

  it("keeps the latest copy of a row that shifts onto a later page while the data changes", async () => {
    const stale = row("1", "2026-12-12 09:00:00", "5");
    const fresh = row("1", "2026-12-12 09:00:00", "6");
    const pages = [
      { code: 0, message: "OK", data: { list: [stale], page_info: { page: 1, total_page: 2 } } },
      {
        code: 0,
        message: "OK",
        data: { list: [fresh, row("2", "2026-12-12 09:00:00", "7")], page_info: { page: 2, total_page: 2 } },
      },
    ];
    const batches = await collectDelivery(reader(paged(pages)).read, hourly);
    expect(batchAt(batches, 0).rowCount).toBe(2);
    expect(listOf(batchAt(batches, 0)).map((item) => item.metrics.spend)).toEqual(["6", "7"]);
  });

  it("keeps both rows of a repeated DST hour in the order the platform returned them", async () => {
    const earlier = row("1", "2026-11-01 01:00:00", "5");
    const later = row("1", "2026-11-01 01:00:00", "9");
    const rows = [row("1", "2026-11-01 00:00:00", "1"), later, earlier, row("1", "2026-11-01 02:00:00", "2")];
    const batches = await collectDelivery(reader(singlePage(rows)).read, {
      ...hourly,
      timezone: "America/Los_Angeles",
      reportingDate: "2026-11-01",
      hours: [14, 15, 16, 17],
    });
    expect(batches).toHaveLength(1);
    expect(batchAt(batches, 0).rowCount).toBe(4);
    expect(listOf(batchAt(batches, 0)).map((item) => item.metrics.spend)).toEqual(["1", "9", "5", "2"]);
  });

  it("keeps both rows of a repeated DST hour when the platform puts them on different pages", async () => {
    const dst = { ...hourly, timezone: "America/Los_Angeles", reportingDate: "2026-11-01", hours: [14, 15, 16, 17] };
    const pageOf = (list: Record<string, unknown>[], page: number, total: number) => ({
      code: 0,
      message: "OK",
      data: { list, page_info: { page, total_page: total } },
    });
    // Only the local date that holds the repeated hour answers; the other local date the pull reads is empty.
    const onDstDay = (pages: unknown[]): FakeRoute => {
      const route = paged(pages);
      return (call) => (call.query.get("start_date") === "2026-11-01" ? route(call) : success({ list: [] }));
    };
    const split = [
      pageOf([row("1", "2026-11-01 00:00:00", "1"), row("1", "2026-11-01 01:00:00", "5")], 1, 2),
      pageOf([row("1", "2026-11-01 01:00:00", "9"), row("1", "2026-11-01 02:00:00", "2")], 2, 2),
    ];
    const kept = listOf(batchAt(await collectDelivery(reader(onDstDay(split)).read, dst), 0));
    expect(kept.map((item) => item.metrics.spend)).toEqual(["1", "5", "9", "2"]);

    const moved = [
      pageOf([row("1", "2026-11-01 01:00:00", "5"), row("1", "2026-11-01 01:00:00", "9")], 1, 2),
      pageOf([row("1", "2026-11-01 01:00:00", "6")], 2, 2),
    ];
    const latest = listOf(batchAt(await collectDelivery(reader(onDstDay(moved)).read, dst), 0));
    expect(latest.map((item) => item.metrics.spend)).toEqual(["9", "6"]);
  });

  it("never splits the two reporting hours of a repeated local hour across payloads", async () => {
    const rows = [
      row("1", "2026-11-01 00:00:00", "1"),
      row("1", "2026-11-01 01:00:00", "5"),
      row("1", "2026-11-01 01:00:00", "9"),
      row("1", "2026-11-01 02:00:00", "2"),
    ];
    const batches = await collectDelivery(reader(singlePage(rows)).read, {
      ...hourly,
      timezone: "America/Los_Angeles",
      reportingDate: "2026-11-01",
      hours: [14, 15, 16, 17],
      maxRowsPerPayload: 1,
    });
    expect(batches.map((batch) => batch.hours)).toEqual([[14], [15, 16], [17]]);
    expect(batches.map((batch) => batch.rowCount)).toEqual([1, 2, 1]);
  });

  it("holds back hours that have not completed", async () => {
    const rows = [
      row("1", "2026-12-12 08:00:00", "5"),
      row("1", "2026-12-12 09:00:00", "6"),
      row("1", "2026-12-12 10:00:00", "7"),
    ];
    const batches = await collectDelivery(reader(singlePage(rows)).read, {
      ...hourly,
      hours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    });
    expect(batches).toHaveLength(1);
    expect(batches[0]?.hours).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(listOf(batchAt(batches, 0)).map((item) => item.dimensions.stat_time_hour)).toEqual([
      "2026-12-12 08:00:00",
      "2026-12-12 09:00:00",
    ]);
  });

  it("still covers the hours of a quiet day so data-core can settle them", async () => {
    const batch = batchAt(await collectDelivery(reader(singlePage([])).read, hourly), 0);
    expect(batch).toMatchObject({ hours: ALL_HOURS, rowCount: 0 });
    expect(listOf(batch)).toEqual([]);
  });

  it("splits a busy day into payloads at hour boundaries that together cover every hour once", async () => {
    const rows = ["08", "09", "09", "10", "11"].map((hour, index) =>
      row(String(index), `2026-12-12 ${hour}:00:00`, "1"),
    );
    const batches = await collectDelivery(reader(singlePage(rows)).read, {
      ...hourly,
      hours: [8, 9, 10, 11],
      maxRowsPerPayload: 2,
    });
    expect(batches.map((batch) => batch.hours)).toEqual([[8], [9], [10, 11]]);
    expect(batches.map((batch) => batch.rowCount)).toEqual([1, 2, 2]);
    expect(batches.map((batch) => batch.part)).toEqual(["h08-08", "h09-09", "h10-11"]);
  });

  it("uses no part name when one payload is enough", async () => {
    const batch = batchAt(
      await collectDelivery(reader(singlePage([row("1", "2026-12-12 09:00:00", "1")])).read, hourly),
      0,
    );
    expect(batch.part).toBeUndefined();
  });

  it("reads both local dates of a UTC-7 account and keeps the rows of the Reporting Date", async () => {
    const route: FakeRoute = (call) => {
      const date = call.query.get("start_date");
      const rows =
        date === "2026-12-11"
          ? [row("1", "2026-12-11 09:00:00", "1"), row("1", "2026-12-11 10:00:00", "2")]
          : [row("1", "2026-12-12 09:00:00", "3"), row("1", "2026-12-12 10:00:00", "4")];
      return success({ list: rows, page_info: { page: 1, total_page: 1 } });
    };
    const { read, calls } = reader(route);
    const batches = await collectDelivery(read, { ...hourly, timezone: "America/Phoenix" });
    expect(calls.map((call) => call.query.get("start_date"))).toEqual([
      "2026-12-11",
      "2026-12-11",
      "2026-12-12",
      "2026-12-12",
    ]);
    const stamps = listOf(batchAt(batches, 0)).map((item) => item.dimensions.stat_time_hour);
    expect(stamps).toEqual(["2026-12-11 10:00:00", "2026-12-12 09:00:00"].sort());
  });

  it("reads one row per day for the daily fallback and flags it hour 0", async () => {
    const dayRow = {
      dimensions: { ad_id: "1", stat_time_day: "2026-09-20 00:00:00" },
      metrics: { campaign_id: "9900000112001", spend: "9", impressions: "100", clicks: "5", currency: "VND" },
    };
    const { read, calls } = reader(singlePage([dayRow]));
    const batches = await collectDelivery(read, {
      ...hourly,
      reportingDate: "2026-09-20",
      granularity: "daily",
      hours: [0],
    });
    expect(JSON.parse(calls[0]?.query.get("dimensions") ?? "null")).toEqual(["ad_id", "stat_time_day"]);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ hours: [0], rowCount: 1 });
  });

  it("reads nothing when no hour is ready", async () => {
    const { read, calls } = reader(singlePage([]));
    expect(await collectDelivery(read, { ...hourly, hours: [] })).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("collectDelivery with a campaign level report that holds more", () => {
  const CAMPAIGN = "9900000112001";

  function campaignRow(stamp: string, metrics: Record<string, string>, id = CAMPAIGN): Record<string, unknown> {
    return {
      dimensions: { campaign_id: id, stat_time_hour: stamp },
      metrics: { spend: "0.00", impressions: "0", clicks: "0", currency: "VND", ...metrics },
    };
  }

  async function collect(
    ads: Record<string, unknown>[],
    campaigns: Record<string, unknown>[],
    request: Partial<Parameters<typeof collectDelivery>[1]> = {},
  ): Promise<ReportItem[]> {
    const { read } = reader(singlePage(ads), singlePage(campaigns));
    return listOf(batchAt(await collectDelivery(read, { ...hourly, ...request }), 0));
  }

  it("puts what the ads lack on the unallocated ad of the campaign", async () => {
    const at = "2026-12-12 09:00:00";
    const rows = await collect(
      [row("1", at, "0.10"), row("2", at, "0.20")],
      [campaignRow(at, { spend: "6.41", impressions: "50", clicks: "2", video_watched_2s: "7" })],
    );
    expect(rows).toHaveLength(3);
    expect(rows.find((item) => item.dimensions.ad_id === `unallocated:${CAMPAIGN}`)).toEqual({
      dimensions: { ad_id: `unallocated:${CAMPAIGN}`, stat_time_hour: at },
      metrics: {
        campaign_id: CAMPAIGN,
        spend: "6.11",
        impressions: "30",
        clicks: "0",
        video_watched_2s: "7",
        currency: "VND",
      },
    });
  });

  it("keeps the whole delivery of a campaign that has no ad row at all", async () => {
    const rows = await collect([], [campaignRow("2026-12-12 09:00:00", { spend: "74.52", impressions: "9" })]);
    expect(rows.map((item) => [item.dimensions.ad_id, item.metrics.spend])).toEqual([
      [`unallocated:${CAMPAIGN}`, "74.52"],
    ]);
  });

  it("adds no row when the ads hold everything or more", async () => {
    const [nine, ten] = ["2026-12-12 09:00:00", "2026-12-12 10:00:00"];
    const rows = await collect(
      [row("1", nine, "0.1"), row("2", nine, "0.2"), row("1", ten, "5")],
      [
        campaignRow(nine, { spend: "0.30", impressions: "20", clicks: "2" }),
        campaignRow(ten, { spend: "4.00", impressions: "9", clicks: "1" }),
      ],
    );
    expect(rows.map((item) => item.dimensions.ad_id)).toEqual(["1", "2", "1"]);
  });

  it("compares the hours of a repeated DST hour one by one and sends both rows", async () => {
    const at = "2026-11-01 01:00:00";
    const rows = await collect(
      [row("1", at, "5"), row("1", at, "9")],
      [
        campaignRow(at, { spend: "5", impressions: "10", clicks: "1" }),
        campaignRow(at, { spend: "12", impressions: "10", clicks: "1" }),
      ],
      { timezone: "America/Los_Angeles", reportingDate: "2026-11-01", hours: [14, 15, 16, 17] },
    );
    const rest = rows.filter((item) => item.dimensions.ad_id.startsWith("unallocated:"));
    expect(rest.map((item) => item.metrics.spend)).toEqual(["0", "3"]);
  });

  it("produces the same payload when the campaigns come in another order", async () => {
    const at = "2026-12-12 09:00:00";
    const campaigns = [campaignRow(at, { spend: "1" }, "11"), campaignRow(at, { spend: "2" }, "22")];
    const forward = await collectDelivery(reader(singlePage([]), singlePage(campaigns)).read, hourly);
    const backward = await collectDelivery(reader(singlePage([]), singlePage([...campaigns].reverse())).read, hourly);
    expect(forward[0]?.rowCount).toBe(2);
    expect(forward[0]?.payload).toBe(backward[0]?.payload);
  });

  // What TikTok answered on 2026-12-24 for 900 of 2431 rows: real ads and metrics, "0" for the campaign and currency.
  function namelessRow(adId: string, stamp: string, spend: string): Record<string, unknown> {
    const { dimensions, metrics } = row(adId, stamp, spend) as { dimensions: object; metrics: object };
    return { dimensions, metrics: { ...metrics, campaign_id: "0", currency: "0" } };
  }

  it("keeps the Spend of ads without a campaign on the unallocated ad of the real campaign", async () => {
    const at = "2026-12-12 09:00:00";
    const rows = await collect(
      [row("1", at, "0.10"), namelessRow("2", at, "0.20"), namelessRow("3", at, "0.30")],
      [campaignRow(at, { spend: "0.60", impressions: "30", clicks: "3" })],
    );
    expect(rows.map((item) => [item.dimensions.ad_id, item.metrics.campaign_id, item.metrics.spend])).toEqual([
      ["1", CAMPAIGN, "0.10"],
      [`unallocated:${CAMPAIGN}`, CAMPAIGN, "0.5"],
    ]);
    expect(rows.map((item) => item.metrics.currency)).toEqual(["VND", "VND"]);
  });

  it("fails the pull when the campaigns do not hold the Spend of the ads without a campaign", async () => {
    const [nine, ten] = ["2026-12-12 09:00:00", "2026-12-12 10:00:00"];
    const ads = [namelessRow("2", nine, "0.20"), namelessRow("2", ten, "0.20")];
    const campaigns = [campaignRow(nine, { spend: "5" }), campaignRow(ten, { spend: "0.19" })];
    await expect(collect(ads, campaigns)).rejects.toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
    // An hour that is held back anyway does not stop the hours that are complete.
    await expect(collect(ads, campaigns, { hours: [9] })).resolves.toHaveLength(1);
  });

  it("fails the pull when a metric of the report is not a number", async () => {
    await expect(collect([], [campaignRow("2026-12-12 09:00:00", { spend: "n/a" })])).rejects.toMatchObject({
      reason: "TIKTOK_UNAVAILABLE",
    });
  });
});
