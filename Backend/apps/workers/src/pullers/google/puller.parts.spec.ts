import { HOURS_PER_PART } from "./delivery";
import { buildPuller, page, pullData, readSearchFixture } from "./testing/fake-google";
import { IngestRaw } from "../../runtime/contract";

import type { AdsCall } from "./testing/fake-google";

const fixture = readSearchFixture();
const TINY = 600;

function structureAds(call: AdsCall): Response {
  if (call.query.includes("FROM campaign")) {
    return page([{ campaign: { id: "9900000022001", name: "Puzzle UA", status: "ENABLED" } }]);
  }
  if (call.query.includes("FROM ad_group_ad_asset_view")) {
    return page([
      {
        adGroupAd: { ad: { id: "9900000023001" } },
        adGroupAdAssetView: { fieldType: "YOUTUBE_VIDEO" },
        asset: { id: "1" },
      },
    ]);
  }
  return page([{ campaign: { id: "9900000022001" }, adGroupAd: { ad: { id: "9900000023001", name: "Ad 1" } } }]);
}

describe("a delivery payload over the byte limit", () => {
  it("is split by blocks of Reporting Hours, one message per block that covers every pulled hour once", async () => {
    const { handler, harness } = buildPuller({ ads: () => page(fixture.results), maxPayloadBytes: TINY });
    const result = await handler(pullData(), harness.context());

    const messages = harness.published.map((message) => IngestRaw.parse(message));
    expect(messages.length).toBeGreaterThan(1);
    expect(result).toMatchObject({ status: "published", payloads: messages.length, published: messages.length });
    const covered = messages.flatMap((message) => message.hours).sort((a, b) => a - b);
    expect(covered).toEqual(Array.from({ length: 20 }, (_, hour) => hour));
    for (const message of messages) {
      const blocks = new Set(message.hours.map((hour) => Math.floor(hour / HOURS_PER_PART)));
      expect(blocks.size).toBe(1);
    }
    expect(new Set(messages.map((message) => message.r2_key)).size).toBe(messages.length);
  });

  it("puts every row in the block of its Reporting Hour and loses none", async () => {
    const { handler, harness } = buildPuller({ ads: () => page(fixture.results), maxPayloadBytes: TINY });
    await handler(pullData(), harness.context());

    let total = 0;
    for (const message of harness.published) {
      const payload = harness.decodeObject(message.r2_key) as { results: { segments: { hour: number } }[] };
      for (const row of payload.results) {
        expect(message.hours).toContain(row.segments.hour);
      }
      total += payload.results.length;
    }
    expect(total).toBe(fixture.results.length);
  });

  it("publishes only the blocks that changed on the next pull", async () => {
    const { handler, harness } = buildPuller({ ads: () => page(fixture.results), maxPayloadBytes: TINY });
    await handler(pullData(), harness.context());
    const first = harness.published.length;
    const again = await handler(pullData(), harness.context());
    expect(again).toMatchObject({ status: "unchanged", published: 0 });
    expect(harness.published).toHaveLength(first);
  });

  it("stays one payload while it fits", async () => {
    const { handler, harness } = buildPuller({ ads: () => page(fixture.results) });
    const result = await handler(pullData(), harness.context());
    expect(result).toMatchObject({ payloads: 1, published: 1 });
  });
});

describe("a structure payload over the byte limit", () => {
  it("is split into one part per result set and still announces each", async () => {
    const { handler, harness } = buildPuller({ ads: structureAds, maxPayloadBytes: 200 });
    const result = await handler(pullData({ kind: "structure" }), harness.context());

    expect(result).toMatchObject({ status: "published", payloads: 3, published: 3 });
    const sets = harness.published.map((message) => {
      const payload = harness.decodeObject(message.r2_key) as {
        campaigns: unknown[];
        ads: unknown[];
        ad_assets: unknown[];
      };
      return [payload.campaigns.length, payload.ads.length, payload.ad_assets.length];
    });
    expect(sets).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
  });
});
