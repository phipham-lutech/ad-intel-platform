import type { AdRef, PlatformRef } from "./refs";
import type { EnrichmentCreative } from "../pullers/ads-management/client";
import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";

export type LinkSource = "enrichment" | "phash" | "manual";

// One row of creative_enrichment_staging that has not been applied yet. `version` is source_updated_at exactly as
// Postgres prints it, so marking the row applied cannot touch a copy that the puller rewrote in the meantime.
export interface StagedEnrichment {
  creative: EnrichmentCreative;
  version: string;
  fetchedAt: Date;
}

export interface StagingCursor {
  version: string;
  assetId: string;
}

export interface MediaState {
  mediaId: string;
  creativeId: string | null;
  // The strongest link the Platform Media has: manual, then enrichment, then phash.
  linkSource: LinkSource | null;
  creativeCreatedAt: Date | null;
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
  // Writes rows with source enrichment only; rows of other sources are never touched.
  writeAttributes(creativeId: string, entries: readonly AttributeEntry[]): Promise<void>;
  // Deletes a Creative that no Platform Media, link or attribute points at any more.
  releaseIfEmpty(creativeId: string): Promise<void>;
  markApplied(assetId: string, version: string): Promise<boolean>;
}

export interface EnrichmentApplyStore {
  listUnapplied(after: StagingCursor | null, limit: number): Promise<StagedEnrichment[]>;
  // Active values of the admin catalog; only these are written as enrichment attributes.
  loadCatalog(): Promise<AttributeCatalog>;
  transaction<T>(work: (tx: ApplyTransaction) => Promise<T>): Promise<T>;
}

// "pending": some reference matched no Platform Media yet, so the row stays unapplied and is retried. "abandoned": the
// same, but the row is older than the give-up window and is closed.
export type AssetOutcome =
  | {
      status: "applied" | "pending" | "abandoned";
      creativeId: string | null;
      created: boolean;
      relinked: number;
      attributes: number;
    }
  | { status: "empty" };
