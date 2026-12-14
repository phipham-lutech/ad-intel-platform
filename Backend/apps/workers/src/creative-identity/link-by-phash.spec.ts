import { linkByPHash, phashConfidence } from "./link-by-phash";
import { MemoryIdentityStore } from "./testing/memory-identity-store";

const BASE = "f0f0f0f0f0f0f0f0";
const ONE_BIT = "f0f0f0f0f0f0f0f1";
const FOUR_BITS = "f0f0f0f0f0f0f0ff";
const FAR = "0f0f0f0f0f0f0f0f";
const THRESHOLD = 6;

describe("linkByPHash", () => {
  it("starts a new Creative for a picture with no neighbour", async () => {
    const store = new MemoryIdentityStore();
    const media = store.addMedia({ externalRef: "vid-1", thumbnailUrl: "https://cdn.example.com/1.jpg" });
    const outcome = await linkByPHash(store, media, BASE, THRESHOLD);
    expect(outcome.status).toBe("created");
    expect(store.creativeOf(media)).not.toBeNull();
    const link = [...store.links.values()][0];
    expect(link).toMatchObject({ mediaId: media, source: "phash", confidence: "1.000" });
    expect(store.media.get(media)?.phash).toBe(BASE);
  });

  it("names a new Creative after the Ad that shows the media, else after the platform's media id", async () => {
    const store = new MemoryIdentityStore();
    const named = store.addMedia({ externalRef: "vid-1", adName: "BS_UGC_question_9x16" });
    const bare = store.addMedia({ externalRef: "vid-2" });
    await linkByPHash(store, named, BASE, THRESHOLD);
    await linkByPHash(store, bare, FAR, THRESHOLD);
    expect(store.creatives.get(store.creativeOf(named) ?? "")).toBe("BS_UGC_question_9x16");
    expect(store.creatives.get(store.creativeOf(bare) ?? "")).toBe("vid-2");
  });

  it("puts two compressions of the same picture into one Creative", async () => {
    const store = new MemoryIdentityStore();
    const first = store.addMedia({ externalRef: "meta-1" });
    const second = store.addMedia({ externalRef: "tiktok-1" });
    await linkByPHash(store, first, BASE, THRESHOLD);
    const outcome = await linkByPHash(store, second, ONE_BIT, THRESHOLD);
    expect(outcome.status).toBe("linked");
    expect(store.creativeOf(second)).toBe(store.creativeOf(first));
    const link = [...store.links.values()].find((candidate) => candidate.mediaId === second);
    expect(link).toMatchObject({ source: "phash", confidence: phashConfidence(1) });
    expect(store.creatives.size).toBe(1);
  });

  it("keeps different pictures in different Creatives", async () => {
    const store = new MemoryIdentityStore();
    const first = store.addMedia({ externalRef: "a" });
    const second = store.addMedia({ externalRef: "b" });
    await linkByPHash(store, first, BASE, THRESHOLD);
    await linkByPHash(store, second, FAR, THRESHOLD);
    expect(store.creativeOf(second)).not.toBe(store.creativeOf(first));
    expect(store.creatives.size).toBe(2);
  });

  it("honours the configured threshold", async () => {
    const strict = new MemoryIdentityStore();
    const a = strict.addMedia({ externalRef: "a" });
    const b = strict.addMedia({ externalRef: "b" });
    await linkByPHash(strict, a, BASE, 3);
    await linkByPHash(strict, b, FOUR_BITS, 3);
    expect(strict.creativeOf(a)).not.toBe(strict.creativeOf(b));

    const loose = new MemoryIdentityStore();
    const c = loose.addMedia({ externalRef: "c" });
    const d = loose.addMedia({ externalRef: "d" });
    await linkByPHash(loose, c, BASE, 4);
    await linkByPHash(loose, d, FOUR_BITS, 4);
    expect(loose.creativeOf(c)).toBe(loose.creativeOf(d));
  });

  it("joins the nearest Creative when several are in range", async () => {
    const store = new MemoryIdentityStore();
    const near = store.addMedia({ externalRef: "near", phash: ONE_BIT });
    const farther = store.addMedia({ externalRef: "farther", phash: "f0f0f0f0f0f0f0fe" });
    const nearCreative = store.addLink(near, "phash");
    store.addLink(farther, "phash");
    const incoming = store.addMedia({ externalRef: "incoming" });
    await linkByPHash(store, incoming, BASE, THRESHOLD);
    expect(store.creativeOf(incoming)).toBe(nearCreative);
  });

  it("never replaces a manual link", async () => {
    const store = new MemoryIdentityStore();
    const anchor = store.addMedia({ externalRef: "anchor" });
    await linkByPHash(store, anchor, BASE, THRESHOLD);
    const manual = store.addMedia({ externalRef: "manual" });
    const chosen = store.addLink(manual, "manual");
    const outcome = await linkByPHash(store, manual, ONE_BIT, THRESHOLD);
    expect(outcome).toEqual({ status: "kept", reason: "manual" });
    expect(store.creativeOf(manual)).toBe(chosen);
    expect(store.media.get(manual)?.phash).toBe(ONE_BIT);
    const link = [...store.links.values()].find((candidate) => candidate.mediaId === manual);
    expect(link?.source).toBe("manual");
  });

  it("never replaces an enrichment link", async () => {
    const store = new MemoryIdentityStore();
    const anchor = store.addMedia({ externalRef: "anchor" });
    await linkByPHash(store, anchor, BASE, THRESHOLD);
    const enriched = store.addMedia({ externalRef: "enriched" });
    const chosen = store.addLink(enriched, "enrichment");
    const outcome = await linkByPHash(store, enriched, BASE, THRESHOLD);
    expect(outcome).toEqual({ status: "kept", reason: "enrichment" });
    expect(store.creativeOf(enriched)).toBe(chosen);
  });

  it("lets a new picture join a Creative that was built by hand", async () => {
    const store = new MemoryIdentityStore();
    const anchor = store.addMedia({ externalRef: "anchor", phash: BASE });
    const manualCreative = store.addLink(anchor, "manual");
    const incoming = store.addMedia({ externalRef: "incoming" });
    await linkByPHash(store, incoming, ONE_BIT, THRESHOLD);
    expect(store.creativeOf(incoming)).toBe(manualCreative);
  });

  it("reports a Platform Media that no longer exists", async () => {
    const store = new MemoryIdentityStore();
    expect(await linkByPHash(store, "00000000-0000-4000-8000-000000000000", BASE, THRESHOLD)).toEqual({
      status: "missing",
    });
  });

  it("leaves an existing pHash link alone when it is already in the nearest Creative", async () => {
    const store = new MemoryIdentityStore();
    const first = store.addMedia({ externalRef: "a" });
    const second = store.addMedia({ externalRef: "b" });
    await linkByPHash(store, first, BASE, THRESHOLD);
    await linkByPHash(store, second, ONE_BIT, THRESHOLD);
    const again = await linkByPHash(store, second, ONE_BIT, THRESHOLD);
    expect(again.status).toBe("unchanged");
  });
});
