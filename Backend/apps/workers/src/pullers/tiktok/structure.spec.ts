import { createReader } from "./reader";
import { MEDIA_INFO_BATCH, MEDIA_INFO_MAX_SPLITS, collectStructure } from "./structure";
import { fakeTiktok, fixture, success, tiktokError, type FakeRoute } from "./testing/fake-tiktok";

const ADVERTISER = "9900000111001";
const EMPTY = { list: [], page_info: { page: 1, total_page: 1 } };

interface Served {
  read: ReturnType<typeof createReader>;
  calls: ReturnType<typeof fakeTiktok>["calls"];
}

function serve(overrides: Record<string, FakeRoute> = {}): Served {
  const listRoute =
    (...names: string[]): FakeRoute =>
    (call) => ({ body: fixture(names[Number(call.query.get("page") ?? "1") - 1] ?? "empty-page.json") });
  const { fetch, calls } = fakeTiktok({
    "campaign/get/": listRoute("campaigns-page-1.json", "campaigns-page-2.json"),
    "adgroup/get/": listRoute("adgroups-page-1.json"),
    "ad/get/": listRoute("ads-page-1.json"),
    "smart_plus/campaign/get/": () => success(EMPTY),
    "smart_plus/adgroup/get/": () => success(EMPTY),
    "smart_plus/ad/get/": () => success(EMPTY),
    "file/video/ad/info/": () => ({ body: fixture("videos-info.json") }),
    "file/image/ad/info/": () => ({ body: fixture("images-info.json") }),
    ...overrides,
  });
  return { read: createReader({ fetch }, "demo_token", () => Promise.resolve()), calls };
}

type Section = Record<string, unknown>[];

async function payloadOf(served: Served): Promise<Record<string, Section | string>> {
  return JSON.parse(await collectStructure(served.read, ADVERTISER)) as Record<string, Section | string>;
}

describe("collectStructure", () => {
  it("asks for at most 100 Smart+ ads per page and for 1000 of every other object", async () => {
    const served = serve();
    await payloadOf(served);
    const sizeOf = (path: string): string | null | undefined =>
      served.calls.find((call) => call.path === path)?.query.get("page_size");
    expect(sizeOf("smart_plus/ad/get/")).toBe("100");
    expect(sizeOf("campaign/get/")).toBe("1000");
    expect(sizeOf("smart_plus/adgroup/get/")).toBe("1000");
  });

  it("collects campaigns across all pages with their app id and status", async () => {
    const payload = await payloadOf(serve());
    const campaigns = payload.campaigns as Section;
    expect(campaigns.map((campaign) => campaign.campaign_id)).toEqual([
      "9900000112001",
      "9900000112002",
      "9900000112003",
    ]);
    expect(campaigns[0]).toMatchObject({ campaign_name: "Puzzle iOS Install", app_id: "9900000114001" });
    expect(campaigns[2]).toMatchObject({ operation_status: "DISABLE" });
  });

  it("collects ad groups, which carry the app of Android campaigns, and ads", async () => {
    const payload = await payloadOf(serve());
    expect((payload.adgroups as Section).map((group) => group.app_id)).toEqual(["9900000114001", "9900000114002"]);
    expect((payload.ads as Section).map((ad) => ad.ad_id)).toEqual(["9900000113001", "9900000113002", "9900000113003"]);
  });

  it("puts the distinct apps of its ad groups on each campaign, in an order the paging cannot change", async () => {
    const link = (name: string): string => `https://play.google.com/store/apps/details?id=com.example.${name}`;
    const adGroup = (id: string, campaign: string, app: string, url?: string): Record<string, unknown> => ({
      adgroup_id: id,
      campaign_id: campaign,
      app_id: app,
      ...(url === undefined ? {} : { app_download_url: url }),
    });
    const adGroups = [
      adGroup("9900000115001", "9900000112001", "9900000114002", link("racer")),
      adGroup("9900000115002", "9900000112001", "9900000114001", link("puzzle")),
      adGroup("9900000115003", "9900000112001", "9900000114001", link("puzzle")),
      adGroup("9900000115004", "9900000112002", "9900000114001"),
      adGroup("9900000115005", "9900000112003", ""),
    ];
    const appsOf = async (list: Record<string, unknown>[]): Promise<unknown[]> => {
      const served = serve({ "adgroup/get/": () => success({ list, page_info: { page: 1, total_page: 1 } }) });
      return ((await payloadOf(served)).campaigns as Section).map((campaign) => campaign.ad_group_apps);
    };
    const expected = [
      [
        { app_id: "9900000114002", app_download_url: link("racer") },
        { app_id: "9900000114001", app_download_url: link("puzzle") },
      ],
      [{ app_id: "9900000114001", app_download_url: null }],
      undefined,
    ];
    expect(await appsOf(adGroups)).toEqual(expected);
    expect(await appsOf([...adGroups].reverse())).toEqual(expected);
  });

  it("resolves the thumbnail of every video and image an ad uses", async () => {
    const served = serve();
    const payload = await payloadOf(served);
    expect((payload.videos as Section).map((video) => video.video_cover_url)).toEqual([
      "https://cdn.example.test/cover/v9900000116001.jpg",
      "https://cdn.example.test/cover/v9900000116002.jpg",
    ]);
    expect((payload.images as Section).map((image) => image.image_id)).toEqual(["img9900000117001"]);
    const videoCall = served.calls.find((call) => call.path === "file/video/ad/info/");
    expect(JSON.parse(videoCall?.query.get("video_ids") ?? "null")).toEqual(["v9900000116001", "v9900000116002"]);
    const imageCall = served.calls.find((call) => call.path === "file/image/ad/info/");
    expect(JSON.parse(imageCall?.query.get("image_ids") ?? "null")).toEqual(["img9900000117001"]);
  });

  it("reads the media of Smart+ ads from their creative list", async () => {
    const served = serve({
      "smart_plus/ad/get/": () =>
        success({
          list: [
            {
              smart_plus_ad_id: "9900000118001",
              ad_name: "Smart A",
              adgroup_id: "9900000115009",
              campaign_id: "9900000112009",
              operation_status: "ENABLE",
              creative_list: [
                {
                  creative_info: {
                    ad_format: "SINGLE_VIDEO",
                    video_info: { video_id: "v9900000116009" },
                    image_info: [{ web_uri: "img9900000117009" }],
                  },
                },
              ],
            },
          ],
          page_info: { page: 1, total_page: 1 },
        }),
    });
    const payload = await payloadOf(served);
    expect((payload.smart_plus_ads as Section).map((ad) => ad.smart_plus_ad_id)).toEqual(["9900000118001"]);
    const videoCall = served.calls.find((call) => call.path === "file/video/ad/info/");
    expect(JSON.parse(videoCall?.query.get("video_ids") ?? "null")).toContain("v9900000116009");
    const imageCall = served.calls.find((call) => call.path === "file/image/ad/info/");
    expect(JSON.parse(imageCall?.query.get("image_ids") ?? "null")).toContain("img9900000117009");
  });

  it("asks for media in batches and skips the lookup when no ad uses any", async () => {
    const served = serve({ "ad/get/": () => success({ list: [], page_info: { page: 1, total_page: 1 } }) });
    const payload = await payloadOf(served);
    expect(payload.videos).toEqual([]);
    expect(payload.images).toEqual([]);
    expect(served.calls.some((call) => call.path.startsWith("file/"))).toBe(false);
  });

  it("keeps the readable images when TikTok refuses a batch for the ones it may not read", async () => {
    const ids = Array.from({ length: 6 }, (_, index) => `img${String(index)}`);
    const denied = new Set(["img1", "img4"]);
    const served = serve({
      "ad/get/": () =>
        success({
          list: [{ ad_id: "9900000119001", ad_name: "Ad", image_ids: ids }],
          page_info: { page: 1, total_page: 1 },
        }),
      "file/image/ad/info/": (call) => {
        const asked = JSON.parse(call.query.get("image_ids") ?? "[]") as string[];
        return asked.some((id) => denied.has(id))
          ? tiktokError(40001, "Insufficient permissions for some images")
          : success({ list: asked.map((id) => ({ image_id: id, image_url: `https://cdn.example.test/${id}.jpg` })) });
      },
    });
    const payload = await payloadOf(served);
    expect((payload.images as Section).map((image) => image.image_id)).toEqual(["img0", "img2", "img3", "img5"]);
  });

  it("stops halving after the split budget and leaves the rest of the images out", async () => {
    const ids = Array.from({ length: MEDIA_INFO_BATCH }, (_, index) => `img${String(index)}`);
    const served = serve({
      "ad/get/": () =>
        success({
          list: [{ ad_id: "9900000119002", ad_name: "Ad", image_ids: ids }],
          page_info: { page: 1, total_page: 1 },
        }),
      "file/image/ad/info/": () => tiktokError(40001, "Insufficient permissions for some images"),
    });
    const payload = await payloadOf(served);
    expect(payload.images).toEqual([]);
    const imageCalls = served.calls.filter((call) => call.path === "file/image/ad/info/");
    expect(imageCalls.length).toBeLessThanOrEqual(1 + 2 * MEDIA_INFO_MAX_SPLITS);
  });

  it("still fails the pull on another media error", async () => {
    const served = serve({
      "ad/get/": () =>
        success({ list: [{ ad_id: "9900000119003", image_ids: ["img0"] }], page_info: { page: 1, total_page: 1 } }),
      "file/image/ad/info/": () => tiktokError(50000, "System error"),
    });
    await expect(payloadOf(served)).rejects.toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
  });

  it("splits a long list of media ids across requests", async () => {
    const ads = Array.from({ length: 120 }, (_, index) => ({
      ad_id: String(9900000119000 + index),
      ad_name: `Ad ${String(index)}`,
      video_id: `v${String(index)}`,
      operation_status: "ENABLE",
    }));
    const served = serve({ "ad/get/": () => success({ list: ads, page_info: { page: 1, total_page: 1 } }) });
    await payloadOf(served);
    const videoCalls = served.calls.filter((call) => call.path === "file/video/ad/info/");
    expect(videoCalls.length).toBeGreaterThan(1);
    const asked = videoCalls.flatMap((call) => JSON.parse(call.query.get("video_ids") ?? "[]") as string[]);
    expect(new Set(asked).size).toBe(120);
  });

  it("returns the same payload for the same account state however the platform pages it", async () => {
    const pages = [fixture("campaigns-page-1.json"), fixture("campaigns-page-2.json")] as {
      data: { list: Record<string, unknown>[] };
    }[];
    const everything = pages.flatMap((page) => page.data.list);
    const reordered = serve({
      "campaign/get/": () => success({ list: [...everything].reverse(), page_info: { page: 1, total_page: 1 } }),
    });
    expect(await collectStructure(reordered.read, ADVERTISER)).toBe(await collectStructure(serve().read, ADVERTISER));
  });

  it("names the advertiser the payload belongs to", async () => {
    expect((await payloadOf(serve())).advertiser_id).toBe(ADVERTISER);
  });
});
