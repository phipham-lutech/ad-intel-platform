import type { ObjectStore } from "../object-store";
import type { DigestIndex, RawPayloadRef } from "../raw-store";

export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, { body: Uint8Array; contentType: string; sha256: string }>();
  puts = 0;

  put(key: string, body: Uint8Array, meta: { contentType: string; sha256: string }): Promise<void> {
    this.puts += 1;
    this.objects.set(key, { body, ...meta });
    return Promise.resolve();
  }
}

export class MemoryDigestIndex implements DigestIndex {
  readonly digests = new Map<string, string>();

  private static keyOf(ref: RawPayloadRef): string {
    return [ref.source, ref.accountId, ref.reportingDate, ref.kind, ref.part ?? ""].join("|");
  }

  get(ref: RawPayloadRef): Promise<string | null> {
    return Promise.resolve(this.digests.get(MemoryDigestIndex.keyOf(ref)) ?? null);
  }

  set(ref: RawPayloadRef, sha256: string): Promise<void> {
    this.digests.set(MemoryDigestIndex.keyOf(ref), sha256);
    return Promise.resolve();
  }
}
