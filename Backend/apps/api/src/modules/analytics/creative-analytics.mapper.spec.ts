import { AnalyticsCreativeDetail } from "./analytics.types";
import { mapCreativeAnalytics } from "./creative-analytics.mapper";
import { contractExample } from "./testing/contract-examples";

const detail = contractExample(
  "analytics-creative-detail.v1",
  AnalyticsCreativeDetail,
  "AnalyticsCreativeDetail",
  "detail",
);

describe("mapCreativeAnalytics", () => {
  it("passes the Hook Rate of each Ad Platform through and keeps the Creative's own as data-core sent it", () => {
    const mapped = mapCreativeAnalytics(detail, new Map());

    expect(mapped.hook_rate).toEqual({ value: null, pending: false });
    expect(mapped.hook_rate_by_platform).toEqual([
      { platform: "meta", hook_rate: { value: "30", pending: false } },
      { platform: "tiktok", hook_rate: { value: "20", pending: false } },
    ]);
  });

  it("maps a Creative on one Ad Platform to an empty split", () => {
    const mapped = mapCreativeAnalytics({ ...detail, hook_rate_by_platform: [] }, new Map());

    expect(mapped.hook_rate_by_platform).toEqual([]);
  });
});
