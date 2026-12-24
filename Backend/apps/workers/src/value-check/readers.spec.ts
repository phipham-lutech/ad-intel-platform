import { googleHours, metaHours, tiktokHours } from "./readers";
import { ZoneClock } from "../pullers/google/reporting-window";
import { HOURLY_BREAKDOWN } from "../pullers/meta/fields";

const zone = new ZoneClock("America/New_York");
const startsMs = [Date.parse("2026-12-23T18:00:00Z")];

describe("account reports of the platforms", () => {
  it("reads the hours of Meta", () => {
    const row = { date_start: "2026-12-23", [HOURLY_BREAKDOWN]: "13:00:00 - 13:59:59", spend: "1.5", impressions: "7" };
    expect(metaHours({ data: [row] }, zone)).toEqual([
      { localDate: "2026-12-23", startsMs, spend: 1.5, impressions: 7, clicks: 0 },
    ]);
  });

  it("refuses a report of Meta that goes on, instead of comparing half of it", () => {
    expect(() => metaHours({ data: [], paging: { next: "https://graph.facebook.com/next" } }, zone)).toThrow(
      "more than one page",
    );
  });

  it("reads the hours of TikTok", () => {
    const list = [
      {
        dimensions: { stat_time_hour: "2026-12-23 13:00:00" },
        metrics: { spend: "1.50", impressions: "7", clicks: "2" },
      },
    ];
    expect(tiktokHours({ list, page_info: { total_page: 1 } }, zone)).toEqual([
      { localDate: "2026-12-23", startsMs, spend: 1.5, impressions: 7, clicks: 2 },
    ]);
    expect(() => tiktokHours({ list, page_info: { total_page: 2 } }, zone)).toThrow("more than one page");
  });

  it("reads the hours of Google Ads, whose JSON leaves zeros out", () => {
    const rows = [
      { segments: { date: "2026-12-23", hour: 13 }, metrics: { costMicros: "1500000", impressions: "7", clicks: "2" } },
      { segments: { date: "2026-12-23" }, metrics: {} },
    ];
    expect(googleHours(rows, zone)).toEqual([
      { localDate: "2026-12-23", startsMs, spend: 1.5, impressions: 7, clicks: 2 },
      {
        localDate: "2026-12-23",
        startsMs: [Date.parse("2026-12-23T05:00:00Z")],
        spend: 0,
        impressions: 0,
        clicks: 0,
      },
    ]);
  });
});
