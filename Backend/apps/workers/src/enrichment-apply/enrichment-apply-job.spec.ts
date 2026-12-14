import { runEnrichmentApply } from "./enrichment-apply-job";
import { MemoryApplyStore } from "./testing/memory-apply-store";
import { creative } from "../pullers/ads-management/testing/fixture";

import type { EnrichmentApplyDeps } from "./enrichment-apply-job";

const META = "act_123";
const DAY_MS = 24 * 60 * 60 * 1000;

function refs(...externalRefs: string[]) {
  return externalRefs.map((external_ref) => ({
    platform: "META" as const,
    ad_account_external_id: META,
    external_ref,
  }));
}

function setup(overrides: Partial<EnrichmentApplyDeps> = {}) {
  const store = new MemoryApplyStore();
  store.catalog = { concept: ["tutorial", "before_after"], aspect_ratio: ["9x16"], hook_type: ["question"] };
  const warnings: string[] = [];
  const deps: EnrichmentApplyDeps = {
    store,
    batchSize: 10,
    maxPerRun: 100,
    giveUpDays: 7,
    logger: { warn: (message) => warnings.push(message) },
    ...overrides,
  };
  return { store, deps, warnings };
}

describe("runEnrichmentApply", () => {
  it("links a Platform Media whose id matches the enrichment with source enrichment", async () => {
    const { store, deps } = setup();
    const mediaId = store.addMedia("META", META, "video_77");
    const item = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77"), ad_refs: [] });
    store.stage(item);

    const result = await runEnrichmentApply(deps);

    expect(result).toMatchObject({ processed: 1, applied: 1, createdCreatives: 1, relinkedMedia: 1 });
    const links = store.linksOf(mediaId);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ source: "enrichment", confidence: "1.000" });
    expect(store.media.get(mediaId)?.creativeId).toBe(links[0]?.creativeId);
    expect(store.creatives.get(links[0]?.creativeId ?? "")?.name).toBe(item.original_name);
    expect(store.isApplied(item.asset_id)).toBe(true);
  });

  it("links every Platform Media of one asset, across platforms and through an ad, to one Creative", async () => {
    const { store, deps } = setup();
    const viaRef = store.addMedia("META", META, "video_77");
    const viaTikTok = store.addMedia("TIKTOK", "tt-1", "tt-media");
    const viaAd = store.addMedia("META", META, "image_hash_9");
    store.addAd("META", META, "ad_9", viaAd);
    store.stage(
      creative(1, "2026-12-14T00:00:00Z", {
        platform_refs: [
          ...refs("video_77"),
          { platform: "TIKTOK", ad_account_external_id: "tt-1", external_ref: "tt-media" },
        ],
        ad_refs: [{ platform: "META", ad_account_external_id: META, external_ad_id: "ad_9" }],
      }),
    );

    const result = await runEnrichmentApply(deps);

    expect(result).toMatchObject({ applied: 1, createdCreatives: 1, relinkedMedia: 3 });
    const creatives = new Set([viaRef, viaTikTok, viaAd].map((id) => store.media.get(id)?.creativeId));
    expect(creatives.size).toBe(1);
    expect(store.creatives.size).toBe(1);
  });

  it("writes enrichment attributes and does not overwrite a manual one", async () => {
    const { store, deps } = setup();
    const mediaId = store.addMedia("META", META, "video_77");
    const existing = store.addCreative("existing");
    store.link(mediaId, existing, "manual");
    store.attributes.push({
      creativeId: existing,
      attribute: "aspect_ratio",
      source: "manual",
      value: "1x1",
      confidence: "1.000",
    });
    store.stage(creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77"), ad_refs: [] }));

    await runEnrichmentApply(deps);

    const manual = store.attributes.find((row) => row.source === "manual");
    expect(manual).toMatchObject({ value: "1x1", confidence: "1.000" });
    const enrichment = store.attributes.find((row) => row.source === "enrichment" && row.attribute === "aspect_ratio");
    expect(enrichment).toMatchObject({ value: "9x16", creativeId: existing });
    expect(store.effective(existing, "aspect_ratio")).toMatchObject({ source: "manual", value: "1x1" });
  });

  it("keeps a manual link and attaches the asset's other media to the operator's Creative", async () => {
    const { store, deps } = setup();
    const manualMedia = store.addMedia("META", META, "video_77");
    const freeMedia = store.addMedia("META", META, "video_78");
    const operatorCreative = store.addCreative("operator");
    store.link(manualMedia, operatorCreative, "manual");
    store.stage(creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77", "video_78"), ad_refs: [] }));

    const result = await runEnrichmentApply(deps);

    expect(result.relinkedMedia).toBe(1);
    expect(store.linksOf(manualMedia)).toEqual([
      expect.objectContaining({ source: "manual", creativeId: operatorCreative }),
    ]);
    expect(store.linksOf(freeMedia)).toEqual([
      expect.objectContaining({ source: "enrichment", creativeId: operatorCreative }),
    ]);
  });

  it("replaces a pHash link with the enrichment link and removes the Creative that became empty", async () => {
    const { store, deps } = setup();
    const hashed = store.addMedia("META", META, "video_77");
    const lonely = store.addCreative("by-phash");
    store.link(hashed, lonely, "phash");
    const other = store.addMedia("TIKTOK", "tt-1", "tt-media");
    const group = store.addCreative("older-group");
    store.link(other, group, "phash");
    store.creatives.set(lonely, { name: "by-phash", createdAt: 100 });
    store.creatives.set(group, { name: "older-group", createdAt: 1 });
    store.stage(
      creative(1, "2026-12-14T00:00:00Z", {
        platform_refs: [
          ...refs("video_77"),
          { platform: "TIKTOK", ad_account_external_id: "tt-1", external_ref: "tt-media" },
        ],
        ad_refs: [],
      }),
    );

    await runEnrichmentApply(deps);

    expect(store.linksOf(hashed)).toEqual([expect.objectContaining({ source: "enrichment", creativeId: group })]);
    expect(store.media.get(hashed)?.creativeId).toBe(group);
    expect(store.creatives.has(lonely)).toBe(false);
    expect(store.creatives.has(group)).toBe(true);
  });

  it("is idempotent: a second run changes nothing and a changed asset is applied again", async () => {
    const { store, deps } = setup();
    const mediaId = store.addMedia("META", META, "video_77");
    const first = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77"), ad_refs: [] });
    store.stage(first);
    await runEnrichmentApply(deps);
    const creativeId = store.media.get(mediaId)?.creativeId;

    const again = await runEnrichmentApply(deps);
    expect(again.processed).toBe(0);

    store.stage(
      creative(1, "2026-12-14T01:00:00Z", {
        platform_refs: refs("video_77"),
        ad_refs: [],
        naming: { ...first.naming, concept: "tutorial" },
      }),
    );
    const changed = await runEnrichmentApply(deps);
    expect(changed).toMatchObject({ processed: 1, applied: 1, createdCreatives: 0, relinkedMedia: 0 });
    expect(store.media.get(mediaId)?.creativeId).toBe(creativeId);
    expect(store.links).toHaveLength(1);
    expect(store.attributes.find((row) => row.attribute === "concept")).toMatchObject({ value: "tutorial" });
  });

  it("keeps an asset pending until its Platform Media exist, then gives up after the window", async () => {
    const { store, deps } = setup();
    const item = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77"), ad_refs: [] });
    store.stage(item, new Date("2026-12-14T00:00:00Z"));
    const now = (): Date => new Date("2026-12-15T00:00:00Z");

    expect(await runEnrichmentApply({ ...deps, now })).toMatchObject({ pending: 1, applied: 0 });
    expect(store.isApplied(item.asset_id)).toBe(false);

    const mediaId = store.addMedia("META", META, "video_77");
    expect(await runEnrichmentApply({ ...deps, now })).toMatchObject({ applied: 1 });
    expect(store.linksOf(mediaId)).toHaveLength(1);

    const stale = creative(2, "2026-12-01T00:00:00Z", { platform_refs: refs("missing"), ad_refs: [] });
    store.stage(stale, new Date(now().getTime() - 8 * DAY_MS));
    expect(await runEnrichmentApply({ ...deps, now })).toMatchObject({ abandoned: 1 });
    expect(store.isApplied(stale.asset_id)).toBe(true);
  });

  it("applies the matched part right away and keeps the row pending for the unmatched reference", async () => {
    const { store, deps } = setup();
    const mediaId = store.addMedia("META", META, "video_77");
    const item = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77", "video_late"), ad_refs: [] });
    store.stage(item);

    expect(await runEnrichmentApply(deps)).toMatchObject({ pending: 1, applied: 0, relinkedMedia: 1 });
    expect(store.linksOf(mediaId)).toHaveLength(1);
    expect(store.isApplied(item.asset_id)).toBe(false);

    const late = store.addMedia("META", META, "video_late");
    expect(await runEnrichmentApply(deps)).toMatchObject({ applied: 1, relinkedMedia: 1, createdCreatives: 0 });
    expect(store.media.get(late)?.creativeId).toBe(store.media.get(mediaId)?.creativeId);
    expect(store.creatives.size).toBe(1);
  });

  it("closes an asset without references and processes the rest when one asset fails", async () => {
    const { store, deps, warnings } = setup();
    const noRefs = creative(1, "2026-12-14T00:00:00Z", { platform_refs: [], ad_refs: [] });
    const broken = creative(2, "2026-12-14T00:01:00Z", { platform_refs: refs("video_a"), ad_refs: [] });
    const fine = creative(3, "2026-12-14T00:02:00Z", { platform_refs: refs("video_b"), ad_refs: [] });
    store.stage(noRefs);
    store.stage(broken);
    store.stage(fine);
    store.addMedia("META", META, "video_a");
    const good = store.addMedia("META", META, "video_b");
    store.failOnAsset = broken.original_name;

    const result = await runEnrichmentApply(deps);

    expect(result).toMatchObject({ processed: 3, empty: 1, failed: 1, applied: 1 });
    expect(warnings).toEqual([expect.stringContaining(broken.asset_id)]);
    expect(store.isApplied(noRefs.asset_id)).toBe(true);
    expect(store.isApplied(broken.asset_id)).toBe(false);
    expect(store.media.get(good)?.creativeId).not.toBeNull();
  });

  it("stops at maxPerRun and continues from the next unapplied asset", async () => {
    const { store, deps } = setup({ batchSize: 2, maxPerRun: 3 });
    for (let index = 1; index <= 5; index += 1) {
      store.addMedia("META", META, `video_${String(index)}`);
      store.stage(
        creative(index, `2026-12-14T00:0${String(index)}:00Z`, {
          platform_refs: refs(`video_${String(index)}`),
          ad_refs: [],
        }),
      );
    }
    expect(await runEnrichmentApply(deps)).toMatchObject({ processed: 3, applied: 3 });
    expect(await runEnrichmentApply(deps)).toMatchObject({ processed: 2, applied: 2 });
  });
});
