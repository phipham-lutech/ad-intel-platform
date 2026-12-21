import { runEnrichmentApply } from "./enrichment-apply-job";
import { MemoryApplyStore } from "./testing/memory-apply-store";
import { creative } from "../pullers/ads-management/testing/fixture";
import { readyFacts } from "../pullers/ads-management/testing/video-facts";

import type { EnrichmentApplyDeps } from "./enrichment-apply-job";

const META = "act_123";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function clock(start: string) {
  let current = new Date(start).getTime();
  return {
    now: (): Date => new Date(current),
    advance: (ms: number): void => {
      current += ms;
    },
  };
}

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
    retryMinutes: 30,
    staleRetryHours: 24,
    logger: { warn: (message) => warnings.push(message) },
    ...overrides,
  };
  return { store, deps, warnings };
}

describe("runEnrichmentApply", () => {
  it("applies an asset with ready video facts without writing any video facts", async () => {
    const { store, deps } = setup();
    const mediaId = store.addMedia("META", META, "video_77");
    const called: string[] = [];
    const transaction = store.transaction.bind(store);
    store.transaction = (work) =>
      transaction((tx) =>
        work(
          new Proxy(tx, {
            get(target, name, receiver) {
              called.push(String(name));
              return Reflect.get(target, name, receiver) as unknown;
            },
          }),
        ),
      );
    const item = readyFacts(creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77"), ad_refs: [] }));
    store.stage(item);

    const result = await runEnrichmentApply(deps);

    expect(result).toMatchObject({ processed: 1, applied: 1, relinkedMedia: 1 });
    expect(store.linksOf(mediaId)).toHaveLength(1);
    expect(called.filter((name) => /video/iu.test(name))).toEqual([]);
  });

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

  it("keeps an asset pending until its Platform Media exist and retries it after the retry delay", async () => {
    const { store, deps } = setup();
    const time = clock("2026-12-15T00:00:00Z");
    const item = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77"), ad_refs: [] });
    store.stage(item, new Date("2026-12-14T00:00:00Z"));

    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({ pending: 1, applied: 0 });
    expect(store.isApplied(item.asset_id)).toBe(false);

    const mediaId = store.addMedia("META", META, "video_77");
    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({ processed: 0 });
    time.advance(30 * 60 * 1000);
    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({ applied: 1 });
    expect(store.linksOf(mediaId)).toHaveLength(1);
  });

  it("keeps retrying a stale asset on the slow interval and links Platform Media that arrive late", async () => {
    const { store, deps } = setup();
    const time = clock("2026-12-15T00:00:00Z");
    const stale = creative(2, "2026-12-01T00:00:00Z", { platform_refs: refs("late_media"), ad_refs: [] });
    store.stage(stale, new Date(time.now().getTime() - 8 * DAY_MS));

    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({ stale: 1 });
    expect(store.isApplied(stale.asset_id)).toBe(false);
    time.advance(HOUR_MS);
    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({ processed: 0 });

    const mediaId = store.addMedia("META", META, "late_media");
    time.advance(DAY_MS);
    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({ applied: 1, relinkedMedia: 1 });
    expect(store.linksOf(mediaId)).toEqual([expect.objectContaining({ source: "enrichment", confidence: "1.000" })]);
    expect(store.isApplied(stale.asset_id)).toBe(true);
  });

  it("handles new and changed assets before pending retries, so pending rows never starve them", async () => {
    const { store, deps } = setup({ batchSize: 2, maxPerRun: 3 });
    const time = clock("2026-12-15T00:00:00Z");
    for (let index = 1; index <= 3; index += 1) {
      store.stage(
        creative(index, `2026-12-14T00:0${String(index)}:00Z`, {
          platform_refs: refs(`gone_${String(index)}`),
          ad_refs: [],
        }),
      );
    }
    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({ processed: 3, pending: 3 });

    time.advance(HOUR_MS);
    const mediaId = store.addMedia("META", META, "video_new");
    const fresh = creative(9, "2026-12-14T23:00:00Z", { platform_refs: refs("video_new"), ad_refs: [] });
    store.stage(fresh);
    const result = await runEnrichmentApply({ ...deps, now: time.now, maxPerRun: 1 });

    expect(result).toMatchObject({ processed: 1, applied: 1, pending: 0 });
    expect(store.isApplied(fresh.asset_id)).toBe(true);
    expect(store.media.get(mediaId)?.creativeId).not.toBeNull();
  });

  it("does not merge a second asset into a Creative that pHash grouped with another asset", async () => {
    const { store, deps } = setup();
    const time = clock("2026-12-15T00:00:00Z");
    const first = store.addMedia("META", META, "cut_a");
    const second = store.addMedia("META", META, "cut_b");
    const assetA = creative(1, "2026-12-14T00:00:00Z", {
      platform_refs: refs("cut_a"),
      ad_refs: [],
      naming: { ...creative(1, "2026-12-14T00:00:00Z").naming, concept: "tutorial" },
    });
    store.stage(assetA);
    await runEnrichmentApply({ ...deps, now: time.now });
    const creativeA = store.media.get(first)?.creativeId ?? "";
    store.link(second, creativeA, "phash");

    const assetB = creative(2, "2026-12-14T01:00:00Z", {
      platform_refs: refs("cut_b"),
      ad_refs: [],
      naming: { ...creative(2, "2026-12-14T01:00:00Z").naming, concept: "before_after" },
    });
    store.stage(assetB);
    const result = await runEnrichmentApply({ ...deps, now: time.now });

    expect(result).toMatchObject({ applied: 1, createdCreatives: 1, relinkedMedia: 1 });
    const creativeB = store.media.get(second)?.creativeId ?? "";
    expect(creativeB).not.toBe(creativeA);
    expect(store.linksOf(second)).toEqual([expect.objectContaining({ source: "enrichment", creativeId: creativeB })]);
    expect(store.linksOf(first)).toEqual([expect.objectContaining({ source: "enrichment", creativeId: creativeA })]);
    expect(store.ownerOf(creativeA)).toBe(assetA.asset_id);
    expect(store.ownerOf(creativeB)).toBe(assetB.asset_id);
    expect(store.effective(creativeA, "concept")).toMatchObject({ value: "tutorial" });
    expect(store.effective(creativeB, "concept")).toMatchObject({ value: "before_after" });
  });

  it("leaves a Platform Media that another asset already owns in place and reports it", async () => {
    const { store, deps, warnings } = setup();
    const shared = store.addMedia("META", META, "shared");
    const own = store.addMedia("META", META, "own");
    const assetA = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("shared"), ad_refs: [] });
    store.stage(assetA);
    await runEnrichmentApply(deps);
    const creativeA = store.media.get(shared)?.creativeId;

    store.stage(creative(2, "2026-12-14T01:00:00Z", { platform_refs: refs("shared", "own"), ad_refs: [] }));
    const result = await runEnrichmentApply(deps);

    expect(result).toMatchObject({ applied: 1, contestedMedia: 1, relinkedMedia: 1, createdCreatives: 1 });
    expect(store.media.get(shared)?.creativeId).toBe(creativeA);
    expect(store.media.get(own)?.creativeId).not.toBe(creativeA);
    expect(warnings).toEqual([expect.stringContaining("shares 1 Platform Media")]);
  });

  it("removes enrichment attributes that a newer version of the asset no longer yields", async () => {
    const { store, deps } = setup();
    const mediaId = store.addMedia("META", META, "video_77");
    const base = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77"), ad_refs: [] });
    store.stage({ ...base, naming: { ...base.naming, concept: "tutorial" } });
    await runEnrichmentApply(deps);
    const creativeId = store.media.get(mediaId)?.creativeId ?? "";
    expect(store.effective(creativeId, "concept")).toMatchObject({ source: "enrichment", value: "tutorial" });

    store.stage({ ...base, updated_at: "2026-12-14T02:00:00Z", naming: { ...base.naming, concept: null } });
    await runEnrichmentApply(deps);

    expect(store.effective(creativeId, "concept")).toBeUndefined();
    expect(store.effective(creativeId, "aspect_ratio")).toMatchObject({ source: "enrichment", value: "9x16" });
  });

  it("applies the matched part right away and keeps the row pending for the unmatched reference", async () => {
    const { store, deps } = setup();
    const time = clock("2026-12-15T00:00:00Z");
    const mediaId = store.addMedia("META", META, "video_77");
    const item = creative(1, "2026-12-14T00:00:00Z", { platform_refs: refs("video_77", "video_late"), ad_refs: [] });
    store.stage(item);

    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({
      pending: 1,
      applied: 0,
      relinkedMedia: 1,
    });
    expect(store.linksOf(mediaId)).toHaveLength(1);
    expect(store.isApplied(item.asset_id)).toBe(false);

    const late = store.addMedia("META", META, "video_late");
    time.advance(HOUR_MS);
    expect(await runEnrichmentApply({ ...deps, now: time.now })).toMatchObject({
      applied: 1,
      relinkedMedia: 1,
      createdCreatives: 0,
    });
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
