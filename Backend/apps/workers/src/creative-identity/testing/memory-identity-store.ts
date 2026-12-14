import { randomUUID } from "node:crypto";

import { hammingDistance } from "../phash";

import type {
  CreativeIdentityStore,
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
  thumbnailUrl: string | null;
  phash: string | null;
  creativeId: string | null;
  createdAt: number;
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

  addMedia(input: { externalRef: string; thumbnailUrl?: string | null; phash?: string | null }): string {
    const id = randomUUID();
    this.clock += 1;
    this.media.set(id, {
      id,
      externalRef: input.externalRef,
      thumbnailUrl: input.thumbnailUrl ?? null,
      phash: input.phash ?? null,
      creativeId: null,
      createdAt: this.clock,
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

  listPending(afterId: string | null, limit: number): Promise<PendingMedia[]> {
    const rows = [...this.media.values()]
      .filter((row) => row.thumbnailUrl !== null && row.phash === null && (afterId === null || row.id > afterId))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, limit);
    return Promise.resolve(
      rows.flatMap((row) => (row.thumbnailUrl === null ? [] : [{ id: row.id, thumbnailUrl: row.thumbnailUrl }])),
    );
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
          phash: row.phash,
          creativeId: row.creativeId,
          linkSource: link?.source ?? null,
        };
        return Promise.resolve(identity);
      },
      setPHash: (mediaId, phash) => {
        const row = this.media.get(mediaId);
        if (row) row.phash = phash;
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
