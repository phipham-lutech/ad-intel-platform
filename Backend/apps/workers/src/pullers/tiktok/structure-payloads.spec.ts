import { structurePayloads } from "./structure-payloads";

const snapshot = {
  advertiser_id: "7000000000000000001",
  campaigns: [{ campaign_id: "1" }, { campaign_id: "2" }],
  ads: Array.from({ length: 10 }, (_, index) => ({ ad_id: String(index), ad_name: "x".repeat(40) })),
  videos: [],
};

describe("structurePayloads", () => {
  it("keeps a snapshot that fits in one payload without a part name", () => {
    expect(structurePayloads(snapshot, 10_000)).toEqual([{ payload: JSON.stringify(snapshot) }]);
  });

  it("splits a larger snapshot into slices of each section, every one under the cap and naming the advertiser", () => {
    const parts = structurePayloads(snapshot, 600);
    expect(parts.map((part) => part.part)).toEqual(["campaigns-1", "ads-1", "ads-2"]);
    for (const part of parts) {
      expect(Buffer.byteLength(part.payload)).toBeLessThanOrEqual(600);
      expect(JSON.parse(part.payload)).toMatchObject({ advertiser_id: "7000000000000000001" });
    }
    const ads = parts.flatMap((part) => (JSON.parse(part.payload) as { ads?: unknown[] }).ads ?? []);
    expect(ads).toEqual(snapshot.ads);
  });

  it("gives a row larger than the cap a part of its own rather than dropping it", () => {
    const parts = structurePayloads({ advertiser_id: "1", ads: [{ ad_id: "1", blob: "y".repeat(2_000) }] }, 1_000);
    expect(parts).toHaveLength(1);
    expect(parts[0]?.part).toBe("ads-1");
  });
});
