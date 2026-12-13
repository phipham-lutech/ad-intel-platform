import { buildPuller, jsonResponse, page, pullData, type AdsCall } from "./testing/fake-google";
import { IngestRaw } from "../../runtime/contract";

const CAMPAIGN = {
  campaign: {
    id: "9900000022001",
    name: "Puzzle UA",
    status: "ENABLED",
    appCampaignSetting: { appId: "com.example.puzzle", appStore: "GOOGLE_APP_STORE" },
  },
};

const AD = {
  campaign: { id: "9900000022001" },
  adGroup: { id: "9900000024001" },
  adGroupAd: { ad: { id: "9900000023001", name: "Ad 1" }, status: "ENABLED" },
};

const VIDEO_ASSET = {
  adGroupAd: { ad: { id: "9900000023001" } },
  adGroupAdAssetView: { fieldType: "YOUTUBE_VIDEO" },
  asset: { id: "9900000025001", type: "YOUTUBE_VIDEO", youtubeVideoAsset: { youtubeVideoId: "demo_video_1" } },
};

const IMAGE_ASSET = {
  adGroupAd: { ad: { id: "9900000023001" } },
  adGroupAdAssetView: { fieldType: "MARKETING_IMAGE" },
  asset: { id: "9900000025002", type: "IMAGE", imageAsset: { fullSize: { url: "https://img.example.test/a.png" } } },
};

function structureAds(call: AdsCall): Response {
  if (call.query.includes("FROM campaign")) {
    return page([CAMPAIGN]);
  }
  if (call.query.includes("FROM ad_group_ad_asset_view")) {
    return call.pageToken === undefined ? page([IMAGE_ASSET], "next") : page([VIDEO_ASSET]);
  }
  return page([AD]);
}

describe("Google structure pull", () => {
  it("stores campaigns, ads and their platform media in one Raw Payload and announces it", async () => {
    const { handler, harness, google } = buildPuller({ ads: structureAds });
    const result = await handler(pullData({ kind: "structure" }), harness.context({ queue: "structure-sync" }));

    expect(result).toMatchObject({
      status: "published",
      kind: "structure",
      granularity: "structure",
      rows: 4,
      pages: 4,
    });
    expect(google.adsCalls).toHaveLength(4);
    const message = IngestRaw.parse(harness.published[0]);
    expect(message).toMatchObject({ source: "google", kind: "structure", hours: [], hourly_unavailable: false });
    const payload = harness.decodeObject(message.r2_key) as Record<string, unknown[]>;
    expect(payload.campaigns).toEqual([CAMPAIGN]);
    expect(payload.ads).toEqual([AD]);
    expect(payload.ad_assets).toEqual([IMAGE_ASSET, VIDEO_ASSET]);
  });

  it("writes the structure watermark on hour 0 before reading anything", async () => {
    const { handler, harness, store } = buildPuller({ ads: structureAds });
    await handler(pullData({ kind: "structure" }), harness.context());
    expect(store.events[0]).toEqual({
      type: "pending",
      input: {
        adAccountId: "22222222-2222-4222-8222-222222222222",
        reportingDate: "2026-12-12",
        hours: [0],
        kind: "structure",
        fxProvisional: false,
        hourlyUnavailable: false,
      },
    });
  });

  it("asks for the app id and thumbnail sources and no number at all", async () => {
    const { handler, harness, google } = buildPuller({ ads: structureAds });
    await handler(pullData({ kind: "structure" }), harness.context());
    const joined = google.adsCalls.map((call) => call.query).join("\n");
    expect(joined).toContain("campaign.app_campaign_setting.app_id");
    expect(joined).toContain("asset.youtube_video_asset.youtube_video_id");
    expect(joined).toContain("asset.image_asset.full_size.url");
    expect(joined).not.toContain("metrics.");
  });

  it("does not publish a second time when nothing changed", async () => {
    const { handler, harness } = buildPuller({ ads: structureAds });
    await handler(pullData({ kind: "structure" }), harness.context());
    const again = await handler(pullData({ kind: "structure" }), harness.context());
    expect(again.status).toBe("unchanged");
    expect(harness.published).toHaveLength(1);
  });

  it("publishes nothing when one of the three reads fails", async () => {
    const { handler, harness } = buildPuller({
      ads: (call) => (call.query.includes("ad_group_ad_asset_view") ? jsonResponse(503, {}) : structureAds(call)),
    });
    await expect(handler(pullData({ kind: "structure" }), harness.context())).rejects.toThrow();
    expect(harness.published).toHaveLength(0);
  });
});
