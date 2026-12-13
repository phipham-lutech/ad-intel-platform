import {
  ATOMIC_DELIVERY_METRICS,
  adAssetStructureQuery,
  adStructureQuery,
  campaignStructureQuery,
  dailyDeliveryQuery,
  hourlyDeliveryQuery,
} from "./gaql";

function selectedFields(query: string): string[] {
  const match = /SELECT\s+([\s\S]+?)\s+FROM\s/.exec(query);
  return (match?.[1] ?? "").split(",").map((field) => field.trim());
}

describe("delivery queries", () => {
  it("asks for ad level rows with date and hour between two local dates", () => {
    const query = hourlyDeliveryQuery({ from: "2026-12-11", to: "2026-12-12" });
    expect(query).toContain("FROM ad_group_ad");
    expect(selectedFields(query)).toEqual(
      expect.arrayContaining(["campaign.id", "ad_group_ad.ad.id", "segments.date", "segments.hour"]),
    );
    expect(query).toContain("WHERE segments.date BETWEEN '2026-12-11' AND '2026-12-12'");
  });

  it("drops the hour segment for a day level pull", () => {
    const query = dailyDeliveryQuery("2026-10-01");
    expect(selectedFields(query)).toContain("segments.date");
    expect(selectedFields(query)).not.toContain("segments.hour");
    expect(query).toContain("WHERE segments.date = '2026-10-01'");
  });

  it("selects only atomic metrics and never a ratio computed by the platform", () => {
    for (const query of [
      hourlyDeliveryQuery({ from: "2026-12-12", to: "2026-12-12" }),
      dailyDeliveryQuery("2026-12-12"),
    ]) {
      const metrics = selectedFields(query).filter((field) => field.startsWith("metrics."));
      expect(metrics.sort()).toEqual(ATOMIC_DELIVERY_METRICS.map((name) => `metrics.${name}`).sort());
      expect(metrics.join(" ")).not.toMatch(/ctr|rate|average|share|cost_per|per_conversion/);
    }
  });

  it("rejects a date that is not a calendar date, so a job cannot inject query text", () => {
    expect(() => hourlyDeliveryQuery({ from: "2026-12-12' OR 1=1 --", to: "2026-12-12" })).toThrow(RangeError);
    expect(() => dailyDeliveryQuery("12/12/2026")).toThrow(RangeError);
  });
});

describe("structure queries", () => {
  it("reads the campaign with its app id and store", () => {
    const fields = selectedFields(campaignStructureQuery());
    expect(fields).toEqual(
      expect.arrayContaining([
        "campaign.id",
        "campaign.name",
        "campaign.status",
        "campaign.app_campaign_setting.app_id",
        "campaign.app_campaign_setting.app_store",
      ]),
    );
    expect(campaignStructureQuery()).toContain("FROM campaign");
  });

  it("reads the ad with its name, status and campaign", () => {
    const query = adStructureQuery();
    expect(query).toContain("FROM ad_group_ad");
    expect(selectedFields(query)).toEqual(
      expect.arrayContaining([
        "campaign.id",
        "ad_group.id",
        "ad_group_ad.ad.id",
        "ad_group_ad.ad.name",
        "ad_group_ad.status",
      ]),
    );
  });

  it("reads the video and image assets linked to each ad with the thumbnail source", () => {
    const query = adAssetStructureQuery();
    expect(query).toContain("FROM ad_group_ad_asset_view");
    expect(selectedFields(query)).toEqual(
      expect.arrayContaining([
        "ad_group_ad.ad.id",
        "asset.id",
        "asset.type",
        "asset.youtube_video_asset.youtube_video_id",
        "asset.image_asset.full_size.url",
      ]),
    );
    expect(query).toMatch(/asset\.type IN \('YOUTUBE_VIDEO', 'IMAGE', 'MEDIA_BUNDLE'\)/);
  });

  it("selects no metrics, structure carries no numbers", () => {
    for (const query of [campaignStructureQuery(), adStructureQuery(), adAssetStructureQuery()]) {
      expect(query).not.toContain("metrics.");
    }
  });
});
