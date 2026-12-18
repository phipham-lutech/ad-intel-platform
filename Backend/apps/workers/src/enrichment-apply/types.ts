import type { AdRef, PlatformRef } from "./refs";
import type { VideoFactsWrite } from "./video-facts";
import type { EnrichmentCreative } from "../pullers/ads-management/client";
import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";

export type LinkSource = "enrichment" | "phash" | "manual";

// One row of creative_enrichment_staging that has not been applied yet. `version` is source_updated_at exactly as
// Postgres prints it, so marking the row applied cannot touch a copy that the puller rewrote in the meantime.
// `creativeId` is the Creative the asset already owns. `retry` is true when this version was attempted before and is
// only due again because its retry time has passed.
export interface StagedEnrichment {
  creative: EnrichmentCreative;
  version: string;
  fetchedAt: Date;
  creativeId: string | null;
  retry: boolean;
}

// Fresh rows come before due retries, so retries can never starve new or changed assets.
export interface StagingCursor {
  retry: boolean;
  version: string;
  assetId: string;
}

export interface MediaState {
  mediaId: string;
  creativeId: string | null;
  // The strongest link the Platform Media has: manual, then enrichment, then phash.
  linkSource: LinkSource | null;
  creativeCreatedAt: Date | null;
  // The asset that owns the media's current Creative, if any.
  creativeOwner: string | null;
}

export interface ResolvedRef {
  key: string;
  media: MediaState;
}

export interface AttributeEntry {
  attribute: CreativeAttribute;
  value: string;
  confidence: string;
}

// Everything the apply step does for one asset happens inside one transaction that holds the identity lock, so it never
// interleaves with the pHash linker or with another worker.
export interface ApplyTransaction {
  findMediaByPlatformRefs(refs: readonly PlatformRef[]): Promise<ResolvedRef[]>;
  // Platform Media reached through an Ad that Ads Management says was published from the asset.
  findMediaByAdRefs(refs: readonly AdRef[]): Promise<ResolvedRef[]>;
  createCreative(displayName: string): Promise<string>;
  // Drops the Platform Media's enrichment and pHash links, writes the enrichment link and points
  // platform_media.creative_id at the Creative. A manual link is never passed here.
  linkMedia(mediaId: string, creativeId: string, confidence: string): Promise<void>;
  // Makes the entries the Creative's whole set of enrichment rows: other enrichment rows are deleted, rows of other
  // sources are never touched.
  replaceAttributes(creativeId: string, entries: readonly AttributeEntry[]): Promise<void>;
  // Records that the asset owns the Creative.
  claimCreative(assetId: string, creativeId: string): Promise<void>;
  // Deletes a Creative that no Platform Media, link or attribute points at any more.
  releaseIfEmpty(creativeId: string): Promise<void>;
  markApplied(assetId: string, version: string): Promise<boolean>;
  // Stores the facts on every video of the write; per video the newest source_updated_at wins. Open analysis requests
  // for those videos are closed once the facts are final (ready, failed or not_video).
  writeVideoFacts(write: VideoFactsWrite): Promise<void>;
  // Leaves the row unapplied and skips it until retryAt, unless the puller stores a newer version first.
  deferRetry(assetId: string, version: string, retryAt: Date): Promise<void>;
}

export interface EnrichmentApplyStore {
  // Unapplied rows that are fresh or whose retry time is at or before `now`, fresh first, then oldest change first.
  listDue(after: StagingCursor | null, limit: number, now: Date): Promise<StagedEnrichment[]>;
  // Active values of the admin catalog; only these are written as enrichment attributes.
  loadCatalog(): Promise<AttributeCatalog>;
  transaction<T>(work: (tx: ApplyTransaction) => Promise<T>): Promise<T>;
}

// "pending": some reference matched no Platform Media yet, so the row stays unapplied and is retried soon. "stale": the
// same, but the row is older than the give-up window, so it is only retried on the slow interval. `contested` counts
// Platform Media left on a Creative that another asset owns.
export type AssetOutcome =
  | {
      status: "applied" | "pending" | "stale";
      creativeId: string | null;
      created: boolean;
      relinked: number;
      contested: number;
      attributes: number;
    }
  | { status: "empty" };
