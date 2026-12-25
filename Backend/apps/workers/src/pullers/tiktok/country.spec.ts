import { collectCountryDelivery } from "./country";

import type { TiktokRead } from "./ports";

const DATE = "2026-12-12";
const REQUEST = { advertiserId: "99", timezone: "Asia/Ho_Chi_Minh", reportingDate: DATE };

function row(campaign: string, country: string, spend = "1.50", date = DATE): Record<string, unknown> {
  const impressions = spend === "0.00" ? "0" : "10";
  return {
    dimensions: { campaign_id: campaign, stat_time_day: `${date} 00:00:00`, country_code: country },
    metrics: { spend, impressions, clicks: "0", video_play_actions: "0", video_watched_2s: "0", currency: "USD" },
  };
}

function reader(pages: readonly (readonly unknown[])[]): { read: TiktokRead; queries: Record<string, string>[] } {
  const queries: Record<string, string>[] = [];
  const read = ((_path: string, query: Record<string, string>) => {
    queries.push(query);
    const list = pages[Number(query.page ?? "1") - 1] ?? [];
    return Promise.resolve({ list, page_info: { page: Number(query.page ?? "1"), total_page: pages.length } });
  }) as unknown as TiktokRead;
  return { read, queries };
}

function listOf(payload: string): unknown[] {
  return (JSON.parse(payload) as { data: { list: unknown[] } }).data.list;
}

describe("collectCountryDelivery", () => {
  it("reads the campaign level by day and country, and gives every page in one fixed order", async () => {
    const { read, queries } = reader([[row("2", "KR"), row("1", "VN")], [row("1", "KR")]]);
    const { payload, rowCount } = await collectCountryDelivery(read, REQUEST);
    expect(rowCount).toBe(3);
    expect(listOf(payload)).toEqual([row("1", "KR"), row("1", "VN"), row("2", "KR")]);
    expect(queries[0]).toMatchObject({
      data_level: "AUCTION_CAMPAIGN",
      dimensions: JSON.stringify(["campaign_id", "stat_time_day", "country_code"]),
      start_date: DATE,
      end_date: DATE,
    });
  });

  it("keeps the latest row of a campaign and country that moved between pages", async () => {
    const { read } = reader([[row("1", "KR", "1.00")], [row("1", "KR", "2.00")]]);
    expect(listOf((await collectCountryDelivery(read, REQUEST)).payload)).toEqual([row("1", "KR", "2.00")]);
  });

  it("leaves out the countries a campaign delivered nothing in, and rows of another day", async () => {
    const { read } = reader([[row("1", "KR"), row("1", "US", "0.00"), row("1", "VN", "3.00", "2026-12-11")]]);
    expect(listOf((await collectCountryDelivery(read, REQUEST)).payload)).toEqual([row("1", "KR")]);
  });

  it("fails on a row without its campaign instead of dropping its Spend", async () => {
    const { read } = reader([[row("", "KR")]]);
    await expect(collectCountryDelivery(read, REQUEST)).rejects.toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
  });
});
