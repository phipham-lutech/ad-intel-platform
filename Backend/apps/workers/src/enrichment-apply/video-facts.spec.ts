import { runEnrichmentApply } from "./enrichment-apply-job";
import { MemoryApplyStore } from "./testing/memory-apply-store";
import { videoFactsWrite } from "./video-facts";
import { creative } from "../pullers/ads-management/testing/fixture";
import { readyFacts, videoFacts, withFacts } from "../pullers/ads-management/testing/video-facts";

import type { EnrichmentApplyDeps } from "./enrichment-apply-job";

const ACCOUNT = "act_123";

function metaRefs(...ids: string[]) {
  return ids.map((external_ref) => ({ platform: "META" as const, ad_account_external_id: ACCOUNT, external_ref }));
}

function deps(store: MemoryApplyStore): EnrichmentApplyDeps {
  return {
    store,
    batchSize: 10,
    maxPerRun: 100,
    giveUpDays: 7,
    retryMinutes: 30,
    staleRetryHours: 24,
    logger: { warn: () => undefined },
    now: () => new Date("2026-12-19T06:00:00Z"),
  };
}

describe("videoFactsWrite", () => {
  it("is null for a v1 row and for an asset without a Meta reference", () => {
    expect(videoFactsWrite(creative(1, "2026-12-19T01:00:00Z"))).toBeNull();
    const tiktokOnly = withFacts(
      creative(2, "2026-12-19T01:00:00Z", {
        platform_refs: [{ platform: "TIKTOK", ad_account_external_id: "tt", external_ref: "m1" }],
      }),
      {},
    );
    expect(videoFactsWrite(tiktokOnly)).toBeNull();
  });

  it("carries facts_version, provider/model and analyzed_at of ready facts, once per distinct Meta video", () => {
    const item = readyFacts(
      creative(1, "2026-12-19T01:00:00Z", {
        platform_refs: [
          ...metaRefs("v1"),
          { platform: "META", ad_account_external_id: "act_999", external_ref: "v1" },
          { platform: "TIKTOK", ad_account_external_id: "tt", external_ref: "m1" },
        ],
      }),
    );
    expect(videoFactsWrite(item)).toMatchObject({
      externalRefs: ["v1"],
      status: "ready",
      error: null,
      factsVersion: 1,
      model: "gemini/gemini-2.5-flash",
      analyzedAt: "2026-12-19T03:10:00Z",
      sourceUpdatedAt: "2026-12-19T01:00:00Z",
    });
  });

  it("keeps the error of a failed analysis and no facts", () => {
    const item = withFacts(creative(1, "2026-12-19T01:00:00Z"), {
      video_facts_status: "failed",
      video_facts_error: "not_permitted",
    });
    expect(videoFactsWrite(item)).toMatchObject({ status: "failed", error: "not_permitted", facts: null, model: null });
  });
});

describe("runEnrichmentApply with video facts", () => {
  it("stores the facts of every Meta video, even before any Platform Media of the asset exists", async () => {
    const store = new MemoryApplyStore();
    store.stage(readyFacts(creative(1, "2026-12-19T01:00:00Z", { platform_refs: metaRefs("v1", "v2"), ad_refs: [] })));

    const result = await runEnrichmentApply(deps(store));

    expect(result).toMatchObject({ processed: 1, pending: 1 });
    expect([...store.videoFacts.keys()].sort()).toEqual(["v1", "v2"]);
    expect(store.videoFacts.get("v1")).toMatchObject({ status: "ready", facts: videoFacts() });
  });

  it("lets the newest source_updated_at win per video", async () => {
    const store = new MemoryApplyStore();
    store.stage(readyFacts(creative(1, "2026-12-19T05:00:00Z", { platform_refs: metaRefs("v1"), ad_refs: [] })));
    store.stage(
      withFacts(creative(2, "2026-12-19T01:00:00Z", { platform_refs: metaRefs("v1"), ad_refs: [] }), {
        video_facts_status: "failed",
        video_facts_error: "timeout",
      }),
    );

    await runEnrichmentApply(deps(store));

    expect(store.videoFacts.get("v1")).toMatchObject({ status: "ready", sourceUpdatedAt: "2026-12-19T05:00:00Z" });
  });

  it("keeps linking media and writing enrichment attributes as before", async () => {
    const store = new MemoryApplyStore();
    store.catalog = { aspect_ratio: ["9x16"] };
    const mediaId = store.addMedia("META", ACCOUNT, "v1");
    store.stage(readyFacts(creative(1, "2026-12-19T01:00:00Z", { platform_refs: metaRefs("v1"), ad_refs: [] })));

    const result = await runEnrichmentApply(deps(store));

    expect(result).toMatchObject({ applied: 1, relinkedMedia: 1 });
    expect(store.linksOf(mediaId)[0]?.source).toBe("enrichment");
    expect(store.videoFacts.has("v1")).toBe(true);
  });
});
