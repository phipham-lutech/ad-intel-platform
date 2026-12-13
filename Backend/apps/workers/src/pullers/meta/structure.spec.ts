import { UpstreamError } from "@adintel/platform-clients";

import { AD_FIELDS, AD_SET_FIELDS, CAMPAIGN_FIELDS } from "./fields";
import { fetchStructurePayload } from "./structure";
import { CREDENTIAL, chunk, fakeGraph, graphClient } from "./testing/fake-graph";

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
});
