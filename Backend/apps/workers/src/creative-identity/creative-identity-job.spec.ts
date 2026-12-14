import sharp from "sharp";

import { MAX_RETRYABLE_ATTEMPTS, runCreativeIdentity } from "./creative-identity-job";
import { MemoryIdentityStore } from "./testing/memory-identity-store";
import { ThumbnailFetchError } from "./thumbnail-fetcher";

import type { ThumbnailFetcher } from "./thumbnail-fetcher";

const SIZE = 256;

async function picture(seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const offset = (y * SIZE + x) * 3;
      const blob = Math.hypot(x - (60 + seed * 37), y - (90 + seed * 23)) < 50 + seed * 4 ? 120 : 0;
      raw[offset] = (x * (1 + seed) + blob) % 256;
      raw[offset + 1] = (y * 2 + seed * 40 + blob) % 256;
      raw[offset + 2] = ((x + y) / 2 + seed * 90) % 256;
    }
  }
  return sharp(raw, { raw: { width: SIZE, height: SIZE, channels: 3 } })
    .png()
    .toBuffer();
}

function fetcherFor(files: Record<string, Buffer | ThumbnailFetchError>): ThumbnailFetcher {
  return (url) => {
    const file = files[url];
    if (file === undefined) return Promise.reject(new ThumbnailFetchError("http_status", "404", false));
    return file instanceof ThumbnailFetchError ? Promise.reject(file) : Promise.resolve(file);
  };
}

const silent = { warn: () => undefined };

describe("runCreativeIdentity", () => {
  it("links two compressions of one picture to the same Creative and keeps another picture apart", async () => {
    const original = await picture(1);
    const files = {
      "https://cdn.example.com/meta.png": original,
      "https://cdn.example.com/tiktok.jpg": await sharp(original).jpeg({ quality: 40 }).toBuffer(),
      "https://cdn.example.com/other.png": await picture(3),
    };
    const store = new MemoryIdentityStore();
    const meta = store.addMedia({ externalRef: "meta-1", thumbnailUrl: "https://cdn.example.com/meta.png" });
    const tiktok = store.addMedia({ externalRef: "tt-1", thumbnailUrl: "https://cdn.example.com/tiktok.jpg" });
    const other = store.addMedia({ externalRef: "other", thumbnailUrl: "https://cdn.example.com/other.png" });

    const result = await runCreativeIdentity({
      store,
      fetchThumbnail: fetcherFor(files),
      maxDistance: 6,
      batchSize: 2,
      maxPerRun: 100,
      logger: silent,
    });

    expect(store.creativeOf(meta)).not.toBeNull();
    expect(store.creativeOf(tiktok)).toBe(store.creativeOf(meta));
    expect(store.creativeOf(other)).not.toBe(store.creativeOf(meta));
    expect(result).toMatchObject({ processed: 3, created: 2, linked: 1, failed: 0 });
  });

  it("does not overwrite a manual link and does not touch media that already have a pHash", async () => {
    const original = await picture(1);
    const store = new MemoryIdentityStore();
    const anchor = store.addMedia({ externalRef: "anchor", thumbnailUrl: "https://cdn.example.com/a.png" });
    const manual = store.addMedia({ externalRef: "manual", thumbnailUrl: "https://cdn.example.com/b.png" });
    const chosen = store.addLink(manual, "manual");
    const done = store.addMedia({
      externalRef: "done",
      thumbnailUrl: "https://cdn.example.com/c.png",
      phash: "0000000000000001",
    });
    const fetchThumbnail = jest.fn(
      fetcherFor({ "https://cdn.example.com/a.png": original, "https://cdn.example.com/b.png": original }),
    );
    const result = await runCreativeIdentity({
      store,
      fetchThumbnail,
      maxDistance: 6,
      batchSize: 10,
      maxPerRun: 100,
      logger: silent,
    });
    expect(store.creativeOf(manual)).toBe(chosen);
    expect(store.creativeOf(anchor)).not.toBeNull();
    expect([...store.links.values()].find((link) => link.mediaId === manual)?.source).toBe("manual");
    expect(result.kept).toBe(1);
    expect(fetchThumbnail).not.toHaveBeenCalledWith("https://cdn.example.com/c.png");
    expect(store.media.get(done)?.phash).toBe("0000000000000001");
  });

  it("goes on after a download or decode failure and records it against the thumbnail URL", async () => {
    const store = new MemoryIdentityStore();
    const broken = store.addMedia({ externalRef: "broken", thumbnailUrl: "https://cdn.example.com/missing.png" });
    const garbage = store.addMedia({ externalRef: "garbage", thumbnailUrl: "https://cdn.example.com/garbage.png" });
    const fine = store.addMedia({ externalRef: "fine", thumbnailUrl: "https://cdn.example.com/fine.png" });
    const warn = jest.fn();
    const result = await runCreativeIdentity({
      store,
      fetchThumbnail: fetcherFor({
        "https://cdn.example.com/garbage.png": Buffer.from("not an image"),
        "https://cdn.example.com/fine.png": await picture(2),
      }),
      maxDistance: 6,
      batchSize: 1,
      maxPerRun: 100,
      logger: { warn },
    });
    expect(result).toMatchObject({ processed: 3, created: 1, failed: 2 });
    expect(store.creativeOf(fine)).not.toBeNull();
    expect(store.creativeOf(broken)).toBeNull();
    expect(store.media.get(broken)?.phash).toBeNull();
    expect(store.media.get(garbage)?.phash).toBeNull();
    expect(store.media.get(broken)).toMatchObject({ failedUrl: "https://cdn.example.com/missing.png", retryAt: null });
    expect(store.media.get(garbage)).toMatchObject({ failedUrl: "https://cdn.example.com/garbage.png", retryAt: null });
    expect(await store.listPending(null, 10, new Date())).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("stops after maxPerRun media", async () => {
    const store = new MemoryIdentityStore();
    for (let index = 0; index < 5; index += 1) {
      store.addMedia({
        externalRef: `m${String(index)}`,
        thumbnailUrl: `https://cdn.example.com/${String(index)}.png`,
      });
    }
    const image = await picture(1);
    const files = Object.fromEntries(
      [0, 1, 2, 3, 4].map((index) => [`https://cdn.example.com/${String(index)}.png`, image]),
    );
    const result = await runCreativeIdentity({
      store,
      fetchThumbnail: fetcherFor(files),
      maxDistance: 6,
      batchSize: 2,
      maxPerRun: 3,
      logger: silent,
    });
    expect(result.processed).toBe(3);
    expect((await store.listPending(null, 10, new Date())).length).toBe(2);
  });

  it("reaches a good media in the next run when maxPerRun permanently failing media sort before it", async () => {
    const store = new MemoryIdentityStore();
    const dead = [1, 2, 3].map((index) =>
      store.addMedia({
        id: `00000000-0000-4000-8000-00000000000${String(index)}`,
        externalRef: `dead-${String(index)}`,
        thumbnailUrl: `https://cdn.example.com/expired-${String(index)}.png`,
      }),
    );
    const good = store.addMedia({
      id: "ffffffff-0000-4000-8000-000000000000",
      externalRef: "good",
      thumbnailUrl: "https://cdn.example.com/good.png",
    });
    const fetchThumbnail = jest.fn(fetcherFor({ "https://cdn.example.com/good.png": await picture(1) }));
    const deps = { store, fetchThumbnail, maxDistance: 6, batchSize: 2, maxPerRun: 3, logger: silent };

    const first = await runCreativeIdentity(deps);
    expect(first).toMatchObject({ processed: 3, failed: 3, created: 0 });
    expect(store.creativeOf(good)).toBeNull();

    fetchThumbnail.mockClear();
    const second = await runCreativeIdentity(deps);
    expect(second).toMatchObject({ processed: 1, failed: 0, created: 1 });
    expect(store.creativeOf(good)).not.toBeNull();
    expect(fetchThumbnail).toHaveBeenCalledTimes(1);
    expect(fetchThumbnail).toHaveBeenCalledWith("https://cdn.example.com/good.png");
    for (const id of dead) expect(store.creativeOf(id)).toBeNull();
  });

  it("retries a retryable failure with backoff and gives up after the last attempt", async () => {
    const store = new MemoryIdentityStore();
    const flaky = store.addMedia({ externalRef: "flaky", thumbnailUrl: "https://cdn.example.com/flaky.png" });
    const fetchThumbnail = jest.fn(() => Promise.reject(new ThumbnailFetchError("http_status", "503", true)));
    let clock = new Date("2026-12-14T00:00:00Z");
    const deps = {
      store,
      fetchThumbnail,
      maxDistance: 6,
      batchSize: 10,
      maxPerRun: 100,
      logger: silent,
      now: () => clock,
    };

    await runCreativeIdentity(deps);
    expect(store.media.get(flaky)).toMatchObject({ attempts: 1, retryAt: new Date("2026-12-14T00:15:00Z") });
    expect((await runCreativeIdentity(deps)).processed).toBe(0);

    for (let attempt = 2; attempt <= MAX_RETRYABLE_ATTEMPTS; attempt += 1) {
      const due = store.media.get(flaky)?.retryAt;
      if (!due) throw new Error("expected a retry time");
      clock = due;
      expect((await runCreativeIdentity(deps)).failed).toBe(1);
    }
    expect(store.media.get(flaky)).toMatchObject({ attempts: MAX_RETRYABLE_ATTEMPTS, retryAt: null });
    clock = new Date("2027-12-14T00:00:00Z");
    expect((await runCreativeIdentity(deps)).processed).toBe(0);
    expect(fetchThumbnail).toHaveBeenCalledTimes(MAX_RETRYABLE_ATTEMPTS);
  });

  it("tries a failed media again once structure sync stores a new thumbnail URL", async () => {
    const store = new MemoryIdentityStore();
    const media = store.addMedia({ externalRef: "refreshed", thumbnailUrl: "https://cdn.example.com/old.png" });
    const files = { "https://cdn.example.com/new.png": await picture(2) };
    const deps = { store, fetchThumbnail: fetcherFor(files), maxDistance: 6, batchSize: 10, maxPerRun: 100 };

    expect((await runCreativeIdentity({ ...deps, logger: silent })).failed).toBe(1);
    const row = store.media.get(media);
    if (!row) throw new Error("media missing");
    row.thumbnailUrl = "https://cdn.example.com/new.png";

    expect(await store.listPending(null, 10, new Date())).toEqual([
      { id: media, thumbnailUrl: "https://cdn.example.com/new.png", attempts: 0 },
    ]);
    expect((await runCreativeIdentity({ ...deps, logger: silent })).created).toBe(1);
    expect(store.media.get(media)).toMatchObject({ failedUrl: null, attempts: 0 });
  });
});
