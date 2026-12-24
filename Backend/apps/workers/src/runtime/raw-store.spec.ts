import { createHash } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";

import { R2Key } from "./contract";
import { RawStore, RedisDigestIndex, encodeRawPayload, rawObjectKey, type RawPayloadRef } from "./raw-store";
import { MemoryDigestIndex, MemoryObjectStore } from "./testing/memory-stores";
import { connectTestRedis, describeRedis, uniqueName } from "./testing/redis-test-kit";

import type { Redis } from "ioredis";

const ref: RawPayloadRef = {
  source: "meta",
  accountId: "act_1234567890",
  reportingDate: "2026-12-12",
  kind: "delivery",
};
const payload = JSON.stringify({ data: [{ ad_id: "1", spend: "12.50" }], paging: null });

function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("encodeRawPayload", () => {
  it("hashes the uncompressed payload bytes with sha256", () => {
    expect(encodeRawPayload(payload).sha256).toBe(sha256Of(payload));
  });

  it("produces a zstd frame that decompresses to the original bytes", () => {
    const { body } = encodeRawPayload(payload);
    expect(Buffer.from(body).subarray(0, 4)).toEqual(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]));
    expect(zstdDecompressSync(body).toString("utf8")).toBe(payload);
  });

  it("accepts bytes and text alike", () => {
    expect(encodeRawPayload(Buffer.from(payload)).sha256).toBe(encodeRawPayload(payload).sha256);
  });
});

describe("rawObjectKey", () => {
  it("follows raw/{platform}/{yyyy-mm-dd}/{account}_{sha256}.json.zst", () => {
    const sha = sha256Of(payload);
    expect(rawObjectKey(ref, sha)).toBe(`raw/meta/2026-12-12/act_1234567890_${sha}.json.zst`);
  });

  it("satisfies the ingest-raw.v1 R2Key contract", () => {
    expect(R2Key.safeParse(rawObjectKey(ref, sha256Of(payload))).success).toBe(true);
  });

  it("rejects an account id that would break the key layout", () => {
    expect(() => rawObjectKey({ ...ref, accountId: "act/../1" }, sha256Of(payload))).toThrow();
  });
});

describe("RawStore", () => {
  it("uploads the compressed payload under the content-addressed key", async () => {
    const objects = new MemoryObjectStore();
    const store = new RawStore(objects, new MemoryDigestIndex());
    const saved = await store.save(ref, payload);
    expect(saved).toEqual({ changed: true, sha256: sha256Of(payload), r2Key: rawObjectKey(ref, sha256Of(payload)) });
    expect(objects.puts).toBe(1);
    const stored = objects.objects.get(rawObjectKey(ref, sha256Of(payload)));
    expect(stored?.contentType).toBe("application/zstd");
    expect(stored?.sha256).toBe(sha256Of(payload));
    expect(zstdDecompressSync(stored?.body ?? new Uint8Array()).toString("utf8")).toBe(payload);
  });

  it("skips the upload when the payload has the same sha as the last ingested one", async () => {
    const objects = new MemoryObjectStore();
    const store = new RawStore(objects, new MemoryDigestIndex());
    const first = await store.save(ref, payload);
    await store.remember(ref, first.sha256);
    const second = await store.save(ref, payload);
    expect(second).toEqual({ changed: false, sha256: first.sha256 });
    expect(objects.puts).toBe(1);
  });

  it("saves the payload ingested last again when forced", async () => {
    const objects = new MemoryObjectStore();
    const store = new RawStore(objects, new MemoryDigestIndex());
    const first = await store.save(ref, payload);
    await store.remember(ref, first.sha256);
    expect((await store.save(ref, payload, true)).changed).toBe(true);
    expect(objects.puts).toBe(2);
  });

  it("uploads again when the payload changed", async () => {
    const objects = new MemoryObjectStore();
    const store = new RawStore(objects, new MemoryDigestIndex());
    const first = await store.save(ref, payload);
    await store.remember(ref, first.sha256);
    const changed = await store.save(ref, JSON.stringify({ data: [{ ad_id: "1", spend: "13.00" }] }));
    expect(changed.changed).toBe(true);
    expect(objects.puts).toBe(2);
  });

  it("does not treat a payload as ingested until it is remembered", async () => {
    const objects = new MemoryObjectStore();
    const store = new RawStore(objects, new MemoryDigestIndex());
    await store.save(ref, payload);
    const retry = await store.save(ref, payload);
    expect(retry.changed).toBe(true);
  });

  it("compares against the last payload of the same Ad Account, date and kind only", async () => {
    const objects = new MemoryObjectStore();
    const store = new RawStore(objects, new MemoryDigestIndex());
    const first = await store.save(ref, payload);
    await store.remember(ref, first.sha256);
    const other = await store.save({ ...ref, accountId: "act_999" }, payload);
    expect(other.changed).toBe(true);
    const structure = await store.save({ ...ref, kind: "structure" }, payload);
    expect(structure.changed).toBe(true);
  });

  it("keeps one digest per part so several pages of one pull each stay deduplicated", async () => {
    const objects = new MemoryObjectStore();
    const store = new RawStore(objects, new MemoryDigestIndex());
    const pages = ['{"page":1}', '{"page":2}', '{"page":3}'];
    for (const [index, page] of pages.entries()) {
      const part = { ...ref, part: `page-${String(index)}` };
      const saved = await store.save(part, page);
      await store.remember(part, saved.sha256);
    }
    for (const [index, page] of pages.entries()) {
      expect((await store.save({ ...ref, part: `page-${String(index)}` }, page)).changed).toBe(false);
    }
    expect(objects.puts).toBe(3);
  });

  it("does not remember a payload whose upload failed", async () => {
    const failing = {
      put: () => Promise.reject(new Error("r2 down")),
    };
    const digests = new MemoryDigestIndex();
    const store = new RawStore(failing, digests);
    await expect(store.save(ref, payload)).rejects.toThrow("r2 down");
    expect(digests.digests.size).toBe(0);
  });
});

describeRedis("RedisDigestIndex", () => {
  let redis: Redis;

  beforeAll(() => {
    redis = connectTestRedis();
  });

  afterAll(() => {
    redis.disconnect();
  });

  it("remembers the last digest per pull with an expiry", async () => {
    const index = new RedisDigestIndex(redis, { ttlSeconds: 100 });
    const own: RawPayloadRef = { ...ref, accountId: uniqueName("act") };
    expect(await index.get(own)).toBeNull();
    await index.set(own, sha256Of(payload));
    expect(await index.get(own)).toBe(sha256Of(payload));
    const ttl = await redis.ttl(`ingest:sha:meta:${own.accountId}:2026-12-12:delivery`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(100);
  });

  it("keys the digest of a named part apart from the whole-pull digest", async () => {
    const index = new RedisDigestIndex(redis, { ttlSeconds: 100 });
    const own: RawPayloadRef = { ...ref, accountId: uniqueName("act") };
    await index.set(own, "whole");
    await index.set({ ...own, part: "h07" }, "hour-7");
    expect(await index.get(own)).toBe("whole");
    expect(await index.get({ ...own, part: "h07" })).toBe("hour-7");
    expect(await redis.exists(`ingest:sha:meta:${own.accountId}:2026-12-12:delivery:h07`)).toBe(1);
  });
});
