import { randomUUID } from "node:crypto";

import { PLATFORM_CODES, adRefKey, platformRefKey } from "../refs";

import type { EnrichmentCreative } from "../../pullers/ads-management/client";
import type { AdRef, PlatformRef } from "../refs";
import type {
  ApplyTransaction,
  AttributeEntry,
  EnrichmentApplyStore,
  LinkSource,
  MediaState,
  ResolvedRef,
  StagedEnrichment,
  StagingCursor,
} from "../types";
import type { VideoFactsWrite } from "../video-facts";
import type { AttributeCatalog, AttributeSource, CreativeAttribute } from "@adintel/shared";

export interface MemoryMedia {
  id: string;
  platform: string;
  account: string;
  externalRef: string;
  creativeId: string | null;
}

export interface MemoryLink {
  creativeId: string;
  mediaId: string;
  source: LinkSource;
  confidence: string;
}

export interface MemoryAttribute {
  creativeId: string;
  attribute: CreativeAttribute;
  source: AttributeSource;
  value: string;
  confidence: string;
}

interface StagedRow {
  creative: EnrichmentCreative;
  version: number;
  fetchedAt: Date;
  appliedAt: Date | null;
  creativeId: string | null;
  attemptedVersion: number | null;
  retryAt: Date | null;
}

function isRetry(row: StagedRow): boolean {
  return row.attemptedVersion === row.version;
}

function compareRows(a: StagedRow, b: StagedRow): number {
  return (
    Number(isRetry(a)) - Number(isRetry(b)) ||
    a.version - b.version ||
    a.creative.asset_id.localeCompare(b.creative.asset_id)
  );
}

function isAfter(row: StagedRow, cursor: StagingCursor): boolean {
  const retry = isRetry(row);
  if (retry !== cursor.retry) return retry;
  const version = Number(cursor.version);
  if (row.version !== version) return row.version > version;
  return row.creative.asset_id > cursor.assetId;
}

export class MemoryApplyStore implements EnrichmentApplyStore {
  readonly media = new Map<string, MemoryMedia>();
  readonly creatives = new Map<string, { name: string; createdAt: number }>();
  readonly links: MemoryLink[] = [];
  readonly attributes: MemoryAttribute[] = [];
  readonly staged = new Map<string, StagedRow>();
  readonly ads = new Map<string, string>();
  // Meta video id to the facts stored for it, like creative_video_facts.
  readonly videoFacts = new Map<string, VideoFactsWrite>();
  catalog: AttributeCatalog = {};
  failOnAsset: string | null = null;
  private clock = 0;

  addMedia(platform: keyof typeof PLATFORM_CODES, account: string, externalRef: string): string {
    const id = randomUUID();
    this.media.set(id, { id, platform: PLATFORM_CODES[platform], account, externalRef, creativeId: null });
    return id;
  }

  addAd(platform: keyof typeof PLATFORM_CODES, account: string, adId: string, mediaId: string): void {
    this.ads.set([PLATFORM_CODES[platform], account, adId].join("\u0000"), mediaId);
  }

  addCreative(name: string): string {
    const id = randomUUID();
    this.clock += 1;
    this.creatives.set(id, { name, createdAt: this.clock });
    return id;
  }

  link(mediaId: string, creativeId: string, source: LinkSource): void {
    this.links.push({ creativeId, mediaId, source, confidence: "1.000" });
    const media = this.media.get(mediaId);
    if (media) media.creativeId = creativeId;
  }

  // Like the puller: a newer copy resets applied_at and fetched_at but keeps the owned Creative and retry state.
  stage(creative: EnrichmentCreative, fetchedAt = new Date()): void {
    const known = this.staged.get(creative.asset_id);
    this.staged.set(creative.asset_id, {
      creative,
      version: Date.parse(creative.updated_at),
      fetchedAt,
      appliedAt: null,
      creativeId: known?.creativeId ?? null,
      attemptedVersion: known?.attemptedVersion ?? null,
      retryAt: known?.retryAt ?? null,
    });
  }

  ownerOf(creativeId: string): string | null {
    return [...this.staged.values()].find((row) => row.creativeId === creativeId)?.creative.asset_id ?? null;
  }

  isApplied(assetId: string): boolean {
    return (this.staged.get(assetId)?.appliedAt ?? null) !== null;
  }

  linksOf(mediaId: string): MemoryLink[] {
    return this.links.filter((link) => link.mediaId === mediaId);
  }

  effective(creativeId: string, attribute: CreativeAttribute): MemoryAttribute | undefined {
    const order: AttributeSource[] = ["manual", "enrichment", "naming", "ai"];
    return this.attributes
      .filter((row) => row.creativeId === creativeId && row.attribute === attribute)
      .sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source))[0];
  }

  listDue(after: StagingCursor | null, limit: number, now: Date): Promise<StagedEnrichment[]> {
    const rows = [...this.staged.values()]
      .filter((row) => row.appliedAt === null)
      .filter((row) => !isRetry(row) || row.retryAt === null || row.retryAt.getTime() <= now.getTime())
      .sort(compareRows)
      .filter((row) => after === null || isAfter(row, after))
      .slice(0, limit);
    return Promise.resolve(
      rows.map((row) => ({
        creative: row.creative,
        version: String(row.version),
        fetchedAt: row.fetchedAt,
        creativeId: row.creativeId,
        retry: isRetry(row),
      })),
    );
  }

  loadCatalog(): Promise<AttributeCatalog> {
    return Promise.resolve(this.catalog);
  }

  // Work runs on the live maps and is undone when it throws, like a rolled back transaction.
  async transaction<T>(work: (tx: ApplyTransaction) => Promise<T>): Promise<T> {
    const snapshot = {
      media: [...this.media.values()].map((item) => ({ ...item })),
      creatives: new Map(this.creatives),
      links: this.links.map((item) => ({ ...item })),
      attributes: this.attributes.map((item) => ({ ...item })),
      staged: [...this.staged.values()].map((row) => ({ ...row })),
    };
    try {
      return await work(new MemoryApplyTransaction(this));
    } catch (error) {
      this.media.clear();
      for (const item of snapshot.media) this.media.set(item.id, item);
      this.creatives.clear();
      for (const [id, value] of snapshot.creatives) this.creatives.set(id, value);
      this.links.splice(0, this.links.length, ...snapshot.links);
      this.attributes.splice(0, this.attributes.length, ...snapshot.attributes);
      this.staged.clear();
      for (const row of snapshot.staged) this.staged.set(row.creative.asset_id, row);
      throw error;
    }
  }
}

class MemoryApplyTransaction implements ApplyTransaction {
  constructor(private readonly store: MemoryApplyStore) {}

  private stateOf(media: MemoryMedia): MediaState {
    const order: LinkSource[] = ["manual", "enrichment", "phash"];
    const own = this.store.links
      .filter((link) => link.mediaId === media.id)
      .sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
    const creative = media.creativeId === null ? undefined : this.store.creatives.get(media.creativeId);
    return {
      mediaId: media.id,
      creativeId: media.creativeId,
      linkSource: own[0]?.source ?? null,
      creativeCreatedAt: creative ? new Date(creative.createdAt) : null,
      creativeOwner: media.creativeId === null ? null : this.store.ownerOf(media.creativeId),
    };
  }

  private resolve(key: string, mediaId: string | undefined): ResolvedRef[] {
    const media = mediaId === undefined ? undefined : this.store.media.get(mediaId);
    return media ? [{ key, media: this.stateOf(media) }] : [];
  }

  findMediaByPlatformRefs(refs: readonly PlatformRef[]): Promise<ResolvedRef[]> {
    return Promise.resolve(
      refs.flatMap((ref) => {
        const found = [...this.store.media.values()].find(
          (item) =>
            item.platform === PLATFORM_CODES[ref.platform] &&
            item.account === ref.ad_account_external_id &&
            item.externalRef === ref.external_ref,
        );
        return this.resolve(platformRefKey(ref), found?.id);
      }),
    );
  }

  findMediaByAdRefs(refs: readonly AdRef[]): Promise<ResolvedRef[]> {
    return Promise.resolve(
      refs.flatMap((ref) => {
        const adKey = [PLATFORM_CODES[ref.platform], ref.ad_account_external_id, ref.external_ad_id].join("\u0000");
        return this.resolve(adRefKey(ref), this.store.ads.get(adKey));
      }),
    );
  }

  createCreative(displayName: string): Promise<string> {
    if (this.store.failOnAsset === displayName) return Promise.reject(new Error("forced failure"));
    return Promise.resolve(this.store.addCreative(displayName));
  }

  linkMedia(mediaId: string, creativeId: string, confidence: string): Promise<void> {
    const kept = this.store.links.filter((link) => link.mediaId !== mediaId || link.source === "manual");
    this.store.links.splice(0, this.store.links.length, ...kept, {
      creativeId,
      mediaId,
      source: "enrichment",
      confidence,
    });
    const media = this.store.media.get(mediaId);
    if (media) media.creativeId = creativeId;
    return Promise.resolve();
  }

  replaceAttributes(creativeId: string, entries: readonly AttributeEntry[]): Promise<void> {
    const kept = this.store.attributes.filter(
      (row) =>
        row.creativeId !== creativeId ||
        row.source !== "enrichment" ||
        entries.some((entry) => entry.attribute === row.attribute),
    );
    this.store.attributes.splice(0, this.store.attributes.length, ...kept);
    for (const entry of entries) {
      const row = this.store.attributes.find(
        (item) => item.creativeId === creativeId && item.attribute === entry.attribute && item.source === "enrichment",
      );
      if (row) Object.assign(row, { value: entry.value, confidence: entry.confidence });
      else this.store.attributes.push({ creativeId, source: "enrichment", ...entry });
    }
    return Promise.resolve();
  }

  releaseIfEmpty(creativeId: string): Promise<void> {
    const used =
      [...this.store.media.values()].some((item) => item.creativeId === creativeId) ||
      this.store.links.some((link) => link.creativeId === creativeId) ||
      this.store.attributes.some((row) => row.creativeId === creativeId);
    if (used) return Promise.resolve();
    this.store.creatives.delete(creativeId);
    for (const row of this.store.staged.values()) if (row.creativeId === creativeId) row.creativeId = null;
    return Promise.resolve();
  }

  claimCreative(assetId: string, creativeId: string): Promise<void> {
    const owner = this.store.ownerOf(creativeId);
    if (owner !== null && owner !== assetId) return Promise.reject(new Error("creative already owned"));
    const row = this.store.staged.get(assetId);
    if (row) row.creativeId = creativeId;
    return Promise.resolve();
  }

  deferRetry(assetId: string, version: string, retryAt: Date): Promise<void> {
    const row = this.store.staged.get(assetId);
    if (row?.appliedAt === null && String(row.version) === version) {
      row.attemptedVersion = row.version;
      row.retryAt = retryAt;
    }
    return Promise.resolve();
  }

  writeVideoFacts(write: VideoFactsWrite): Promise<void> {
    for (const ref of write.externalRefs) {
      const known = this.store.videoFacts.get(ref);
      if (!known || Date.parse(known.sourceUpdatedAt) <= Date.parse(write.sourceUpdatedAt)) {
        this.store.videoFacts.set(ref, { ...write, externalRefs: [ref] });
      }
    }
    return Promise.resolve();
  }

  markApplied(assetId: string, version: string): Promise<boolean> {
    const row = this.store.staged.get(assetId);
    if (row?.appliedAt === null && String(row.version) === version) {
      row.appliedAt = new Date();
      return Promise.resolve(true);
    }
    return Promise.resolve(false);
  }
}
