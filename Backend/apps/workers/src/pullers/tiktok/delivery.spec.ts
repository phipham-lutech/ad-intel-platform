import { collectDelivery, type DeliveryBatch } from "./delivery";
import { createReader } from "./reader";
import { fakeTiktok, fixture, paged, success, type FakeRoute } from "./testing/fake-tiktok";

const ADVERTISER = "9900000111001";
const ALL_HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function reader(route: FakeRoute) {
  const { fetch, calls } = fakeTiktok({ "report/integrated/get/": route });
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

function singlePage(rows: Record<string, unknown>[]): FakeRoute {
  return () => success({ list: rows, page_info: { page: 1, total_page: 1 } });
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
  it("reads every page of a multi page report and keeps all rows", async () => {
    const { read, calls } = reader(
      paged([fixture("report-page-1.json"), fixture("report-page-2.json"), fixture("report-page-3.json")]),
    );
    const batches = await collectDelivery(read, hourly);
    expect(calls.map((call) => call.query.get("page"))).toEqual(["1", "2", "3"]);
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

  it("drops a row the platform repeats across pages", async () => {
    const same = row("1", "2026-12-12 09:00:00", "5");
    const pages = [
      { code: 0, message: "OK", data: { list: [same], page_info: { page: 1, total_page: 2 } } },
      {
        code: 0,
        message: "OK",
        data: { list: [same, row("2", "2026-12-12 09:00:00", "7")], page_info: { page: 2, total_page: 2 } },
      },
    ];
    const batches = await collectDelivery(reader(paged(pages)).read, hourly);
    expect(batches[0]?.rowCount).toBe(2);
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
    expect(calls.map((call) => call.query.get("start_date"))).toEqual(["2026-12-11", "2026-12-12"]);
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
