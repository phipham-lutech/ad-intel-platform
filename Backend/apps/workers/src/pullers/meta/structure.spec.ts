import { UpstreamError } from "@adintel/platform-clients";

import { AD_FIELDS, AD_SET_FIELDS, CAMPAIGN_FIELDS } from "./fields";
import { MAX_UNLISTED_CAMPAIGNS, fetchStructurePayload } from "./structure";
import { CREDENTIAL, chunk, fakeGraph, graphClient, type EdgeReply } from "./testing/fake-graph";

const ACCOUNT = "act_9900000011001";
const PARAMS = { pageLimit: 2, maxPages: 10 };

const campaigns = [
  { id: "9900000012002", name: "Puzzle US", status: "ACTIVE", effective_status: "ACTIVE" },
  { id: "9900000012001", name: "Puzzle VN", status: "ACTIVE", effective_status: "ACTIVE" },
  { id: "9900000012003", name: "Brand", status: "PAUSED", effective_status: "PAUSED" },
];
const adSets = [
  {
    id: "9900000014001",
    campaign_id: "9900000012001",
    name: "Android",
    promoted_object: { application_id: "9900000015001", object_store_url: "https://play.google.com/store/apps/x" },
  },
  { id: "9900000014002", campaign_id: "9900000012003", name: "No app" },
];
const ads = [
  {
    id: "9900000013002",
    campaign_id: "9900000012001",
    adset_id: "9900000014001",
    name: "Ad B",
    creative: { id: "9900000016002", image_hash: "abc123", thumbnail_url: "https://cdn.example.test/t2.jpg" },
  },
  {
    id: "9900000013001",
    campaign_id: "9900000012001",
    adset_id: "9900000014001",
    name: "Ad A",
    creative: { id: "9900000016001", video_id: "9900000017001", thumbnail_url: "https://cdn.example.test/t1.jpg" },
  },
];

describe("fetchStructurePayload", () => {
  it("reads campaigns, ad sets and ads and walks every page of each edge", async () => {
    const graph = fakeGraph({ campaigns: chunk(campaigns, 2), adsets: chunk(adSets, 1), ads: chunk(ads, 1) });
    const result = await fetchStructurePayload(graphClient(graph), {
      accountId: ACCOUNT,
      params: PARAMS,
      credential: CREDENTIAL,
    });
    expect(graph.calls.map((call) => call.edge)).toEqual(["campaigns", "campaigns", "adsets", "adsets", "ads", "ads"]);
    expect(result.counts).toEqual({ campaigns: 3, adsets: 2, ads: 2 });
    expect(result.payload.campaigns).toHaveLength(3);
    expect(result.payload.adsets).toHaveLength(2);
    expect(result.payload.ads).toHaveLength(2);
  });

  it("asks each edge for its field list and the page size of the pull", async () => {
    const graph = fakeGraph({ campaigns: [[]], adsets: [[]], ads: [[]] });
    await fetchStructurePayload(graphClient(graph), { accountId: ACCOUNT, params: PARAMS, credential: CREDENTIAL });
    const fieldsOf = (edge: string): string =>
      graph.calls.find((call) => call.edge === edge)?.params.get("fields") ?? "";
    expect(fieldsOf("campaigns")).toBe(CAMPAIGN_FIELDS.join(","));
    expect(fieldsOf("adsets")).toBe(AD_SET_FIELDS.join(","));
    expect(fieldsOf("ads")).toBe(AD_FIELDS.join(","));
    expect(graph.calls.every((call) => call.params.get("limit") === "2")).toBe(true);
  });

  it("keeps the app id and the media ids exactly as Meta sent them", async () => {
    const graph = fakeGraph({ campaigns: [campaigns], adsets: [adSets], ads: [ads] });
    const { payload } = await fetchStructurePayload(graphClient(graph), {
      accountId: ACCOUNT,
      params: PARAMS,
      credential: CREDENTIAL,
    });
    expect(payload.adsets[0]).toMatchObject({ promoted_object: { application_id: "9900000015001" } });
    expect(payload.ads.map((ad) => ad.creative)).toEqual([
      expect.objectContaining({ video_id: "9900000017001", thumbnail_url: "https://cdn.example.test/t1.jpg" }),
      expect.objectContaining({ image_hash: "abc123" }),
    ]);
  });

  it("orders every list by id so that the same structure always hashes the same", async () => {
    const graph = fakeGraph({ campaigns: [campaigns], adsets: [adSets], ads: [ads] });
    const { payload } = await fetchStructurePayload(graphClient(graph), {
      accountId: ACCOUNT,
      params: PARAMS,
      credential: CREDENTIAL,
    });
    expect(payload.campaigns.map((row) => row.id)).toEqual(["9900000012001", "9900000012002", "9900000012003"]);
    expect(payload.ads.map((row) => row.id)).toEqual(["9900000013001", "9900000013002"]);
  });

  it("fails instead of ingesting a structure that was cut at the page cap", async () => {
    const graph = fakeGraph({ campaigns: chunk(campaigns, 1), adsets: [[]], ads: [[]] });
    await expect(
      fetchStructurePayload(graphClient(graph), {
        accountId: ACCOUNT,
        params: { pageLimit: 1, maxPages: 2 },
        credential: CREDENTIAL,
      }),
    ).rejects.toBeInstanceOf(UpstreamError);
  });

  describe("Campaigns the edges leave out", () => {
    const archived = { id: "9900000012009", name: "Puzzle VN old", status: "ACTIVE", effective_status: "ARCHIVED" };
    const archivedAdSet = {
      id: "9900000014009",
      campaign_id: "9900000012009",
      name: "Android old",
      promoted_object: { application_id: "9900000015001" },
    };
    const archivedAd = { id: "9900000013009", campaign_id: "9900000012009", adset_id: "9900000014009", name: "Ad old" };
    const ok = (body: unknown) => ({ status: 200, body });
    const fetchWith = (graph: ReturnType<typeof fakeGraph>, unlistedCampaigns: string[]) =>
      fetchStructurePayload(graphClient(graph), {
        accountId: ACCOUNT,
        params: PARAMS,
        credential: CREDENTIAL,
        unlistedCampaigns,
      });

    it("reads a placeholder Campaign by id with its archived ad sets and Ads", async () => {
      const graph = fakeGraph({
        campaigns: [campaigns],
        adsets: [adSets],
        ads: [ads],
        "9900000012009": ok(archived),
        "9900000012009/adsets": [[archivedAdSet]],
        "9900000012009/ads": [[archivedAd]],
      });
      const { payload, counts } = await fetchWith(graph, ["9900000012009", "9900000012001"]);

      expect(counts).toEqual({ campaigns: 4, adsets: 3, ads: 3 });
      expect(payload.campaigns.map((row) => row.id)).toEqual([
        "9900000012001",
        "9900000012002",
        "9900000012003",
        "9900000012009",
      ]);
      expect(payload.adsets).toContainEqual(archivedAdSet);
      const byId = graph.calls.find((call) => call.path.endsWith("/9900000012009"));
      expect(byId?.params.get("fields")).toBe(CAMPAIGN_FIELDS.join(","));
      const children = graph.calls.filter((call) => call.path.includes("/9900000012009/"));
      expect(children.map((call) => call.params.get("effective_status"))).toEqual([
        expect.stringContaining("ARCHIVED"),
        expect.stringContaining("ARCHIVED"),
      ]);
      expect(children[0]?.params.get("effective_status")).not.toContain("DELETED");
      expect(graph.calls.some((call) => call.path.endsWith("/9900000012001"))).toBe(false);
    });

    it("keeps one row per id when an edge already listed a child", async () => {
      const graph = fakeGraph({
        campaigns: [campaigns],
        adsets: [adSets],
        ads: [[...ads, archivedAd]],
        "9900000012009": ok(archived),
        "9900000012009/adsets": [[]],
        "9900000012009/ads": [[archivedAd]],
      });
      const { payload } = await fetchWith(graph, ["9900000012009"]);
      expect(payload.ads.filter((row) => row.id === "9900000013009")).toHaveLength(1);
    });

    it("skips a Campaign Meta refuses to serve and reads the next one", async () => {
      const graph = fakeGraph({
        campaigns: [campaigns],
        adsets: [adSets],
        ads: [ads],
        "9900000012008": { status: 400, body: { error: { message: "Unsupported get request", code: 100 } } },
        "9900000012009": ok(archived),
        "9900000012009/adsets": [[]],
        "9900000012009/ads": [[]],
      });
      const { payload } = await fetchWith(graph, ["9900000012008", "9900000012009"]);
      expect(payload.campaigns.map((row) => row.id)).toContain("9900000012009");
      expect(payload.campaigns.map((row) => row.id)).not.toContain("9900000012008");
    });

    it("fails the pull when the token stops working, so the job retries", async () => {
      const graph = fakeGraph({
        campaigns: [campaigns],
        adsets: [adSets],
        ads: [ads],
        "9900000012009": { status: 401, body: { error: { message: "Invalid OAuth access token", code: 190 } } },
      });
      await expect(fetchWith(graph, ["9900000012009"])).rejects.toBeInstanceOf(UpstreamError);
    });

    it("reads at most a capped number of placeholders in one pull", async () => {
      const ids = Array.from({ length: MAX_UNLISTED_CAMPAIGNS + 5 }, (_, index) => String(9800000000000 + index));
      const replies: Record<string, EdgeReply> = Object.fromEntries(
        ids.flatMap((id): [string, EdgeReply][] => [
          [id, ok({ id, name: id, status: "PAUSED", effective_status: "ARCHIVED" })],
          [`${id}/adsets`, [[]]],
          [`${id}/ads`, [[]]],
        ]),
      );
      const graph = fakeGraph({ campaigns: [[]], adsets: [[]], ads: [[]], ...replies });
      const { counts } = await fetchWith(graph, ids);
      expect(counts.campaigns).toBe(MAX_UNLISTED_CAMPAIGNS);
    });
  });
});
