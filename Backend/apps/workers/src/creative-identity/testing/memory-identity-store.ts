import { randomUUID } from "node:crypto";

import { hammingDistance } from "../phash";

import type {
  CreativeIdentityStore,
  HashFailure,
  IdentityTransaction,
  LinkSource,
  MediaIdentity,
  MediaLink,
  NearestMedia,
  PendingMedia,
} from "../types";

export interface MemoryMedia {
  id: string;
  externalRef: string;
  adName: string | null;
  thumbnailUrl: string | null;
  phash: string | null;
  creativeId: string | null;
  createdAt: number;
  failedUrl: string | null;
  attempts: number;
  retryAt: Date | null;
}

export interface MemoryLink {
  creativeId: string;
  mediaId: string;
  source: LinkSource;
  confidence: string;
}

export class MemoryIdentityStore implements CreativeIdentityStore {
  readonly media = new Map<string, MemoryMedia>();
  readonly creatives = new Map<string, string>();
  readonly links = new Map<string, MemoryLink>();
  private clock = 0;

  addMedia(input: {
    id?: string;
    externalRef: string;
    adName?: string;
    thumbnailUrl?: string | null;
    phash?: string | null;
  }): string {
    const id = input.id ?? randomUUID();
    this.clock += 1;
    this.media.set(id, {
      id,
      externalRef: input.externalRef,
      adName: input.adName ?? null,
      thumbnailUrl: input.thumbnailUrl ?? null,
      phash: input.phash ?? null,
      creativeId: null,
      createdAt: this.clock,
      failedUrl: null,
      attempts: 0,
      retryAt: null,
    });
    return id;
  }

  addLink(mediaId: string, source: LinkSource, creativeId?: string): string {
    const target = creativeId ?? randomUUID();
    this.creatives.set(target, `creative ${target}`);
    this.applyLink({ mediaId, creativeId: target, source, confidence: "1.000" });
    return target;
  }

  creativeOf(mediaId: string): string | null {
    return this.media.get(mediaId)?.creativeId ?? null;
  }

  listPending(afterId: string | null, limit: number, now: Date): Promise<PendingMedia[]> {
    const pending: PendingMedia[] = [];
    for (const row of [...this.media.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (row.thumbnailUrl === null || row.phash !== null || (afterId !== null && row.id <= afterId)) continue;
      const sameUrl = row.failedUrl === row.thumbnailUrl;
      if (sameUrl && (row.retryAt === null || row.retryAt > now)) continue;
      pending.push({ id: row.id, thumbnailUrl: row.thumbnailUrl, attempts: sameUrl ? row.attempts : 0 });
    }
    return Promise.resolve(pending.slice(0, limit));
  }

  recordFailure(failure: HashFailure): Promise<void> {
    const row = this.media.get(failure.mediaId);
    if (row?.phash === null) {
      row.failedUrl = failure.thumbnailUrl;
      row.attempts = failure.attempts;
      row.retryAt = failure.retryAt;
    }
    return Promise.resolve();
  }

  async transaction<T>(work: (tx: IdentityTransaction) => Promise<T>): Promise<T> {
    return work(this.transactionView());
  }

  applyLink(link: MediaLink): void {
    for (const key of [...this.links.keys()]) {
      if (this.links.get(key)?.mediaId === link.mediaId) this.links.delete(key);
    }
    this.links.set(`${link.creativeId}:${link.mediaId}`, { ...link });
    const row = this.media.get(link.mediaId);
    if (row) row.creativeId = link.creativeId;
  }

  private transactionView(): IdentityTransaction {
    return {
      getMedia: (mediaId) => {
        const row = this.media.get(mediaId);
        if (!row) return Promise.resolve(null);
        const link = [...this.links.values()].find((candidate) => candidate.mediaId === mediaId);
        const identity: MediaIdentity = {
          id: row.id,
          externalRef: row.externalRef,
          displayName: row.adName ?? row.externalRef,
          phash: row.phash,
          creativeId: row.creativeId,
          linkSource: link?.source ?? null,
        };
        return Promise.resolve(identity);
      },
      setPHash: (mediaId, phash) => {
        const row = this.media.get(mediaId);
        if (row) {
          row.phash = phash;
          row.failedUrl = null;
          row.attempts = 0;
          row.retryAt = null;
        }
        return Promise.resolve();
      },
      findNearest: (phash, maxDistance, excludeMediaId) => {
        let best: (NearestMedia & { createdAt: number }) | null = null;
        for (const row of this.media.values()) {
          if (row.id === excludeMediaId || row.phash === null || row.creativeId === null) continue;
          const distance = hammingDistance(phash, row.phash);
          if (distance > maxDistance) continue;
          if (
            best === null ||
            distance < best.distance ||
            (distance === best.distance && row.createdAt < best.createdAt)
          ) {
            best = { mediaId: row.id, creativeId: row.creativeId, distance, createdAt: row.createdAt };
          }
        }
        return Promise.resolve(
          best === null ? null : { mediaId: best.mediaId, creativeId: best.creativeId, distance: best.distance },
        );
      },
      createCreative: (displayName) => {
        const id = randomUUID();
        this.creatives.set(id, displayName);
        return Promise.resolve(id);
      },
      linkMedia: (link) => {
        this.applyLink(link);
        return Promise.resolve();
      },
    };
  }
}
