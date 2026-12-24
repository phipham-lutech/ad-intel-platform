import { createHash } from "node:crypto";
import { zstdCompressSync } from "node:zlib";

import { R2Key } from "./contract";

import type { ObjectStore } from "./object-store";
import type { Redis } from "ioredis";

export interface RawPayloadRef {
  source: string;
  accountId: string;
  reportingDate: string;
  kind: string;
  part?: string;
}

export interface EncodedPayload {
  body: Uint8Array;
  sha256: string;
}

export type SavedPayload = { changed: true; sha256: string; r2Key: string } | { changed: false; sha256: string };

export interface DigestIndex {
  get(ref: RawPayloadRef): Promise<string | null>;
  set(ref: RawPayloadRef, sha256: string): Promise<void>;
}

const CONTENT_TYPE = "application/zstd";
const DEFAULT_DIGEST_TTL_SECONDS = 14 * 24 * 60 * 60;

export function encodeRawPayload(payload: string | Uint8Array): EncodedPayload {
  const bytes = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  return { body: zstdCompressSync(bytes), sha256: createHash("sha256").update(bytes).digest("hex") };
}

export function rawObjectKey(ref: RawPayloadRef, sha256: string): string {
  const key = `raw/${ref.source}/${ref.reportingDate}/${ref.accountId}_${sha256}.json.zst`;
  const parsed = R2Key.safeParse(key);
  if (!parsed.success) {
    throw new Error(`raw payload key is not a valid R2 key: ${key}`);
  }
  return parsed.data;
}

export class RawStore {
  constructor(
    private readonly objects: ObjectStore,
    private readonly digests: DigestIndex,
  ) {}

  // `force` stores a payload again although it is the last one ingested.
  async save(ref: RawPayloadRef, payload: string | Uint8Array, force = false): Promise<SavedPayload> {
    const { body, sha256 } = encodeRawPayload(payload);
    if (!force && (await this.digests.get(ref)) === sha256) {
      return { changed: false, sha256 };
    }
    const r2Key = rawObjectKey(ref, sha256);
    await this.objects.put(r2Key, body, { contentType: CONTENT_TYPE, sha256 });
    return { changed: true, sha256, r2Key };
  }

  async remember(ref: RawPayloadRef, sha256: string): Promise<void> {
    await this.digests.set(ref, sha256);
  }
}

export class RedisDigestIndex implements DigestIndex {
  private readonly ttlSeconds: number;

  constructor(
    private readonly redis: Redis,
    options: { ttlSeconds?: number } = {},
  ) {
    this.ttlSeconds = options.ttlSeconds ?? DEFAULT_DIGEST_TTL_SECONDS;
  }

  get(ref: RawPayloadRef): Promise<string | null> {
    return this.redis.get(digestKey(ref));
  }

  async set(ref: RawPayloadRef, sha256: string): Promise<void> {
    await this.redis.set(digestKey(ref), sha256, "EX", this.ttlSeconds);
  }
}

// A pull that ingests several payloads for one ref (pages, hour chunks) must give each a stable part name,
// otherwise each payload overwrites the digest of the previous one and none of them is ever deduplicated.
export function digestKey(ref: RawPayloadRef): string {
  const base = `ingest:sha:${ref.source}:${ref.accountId}:${ref.reportingDate}:${ref.kind}`;
  return ref.part === undefined ? base : `${base}:${ref.part}`;
}
