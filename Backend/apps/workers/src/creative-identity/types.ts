export type LinkSource = "enrichment" | "phash" | "manual";

export interface PendingMedia {
  id: string;
  thumbnailUrl: string;
}

export interface MediaIdentity {
  id: string;
  externalRef: string;
  phash: string | null;
  creativeId: string | null;
  linkSource: LinkSource | null;
}

export interface NearestMedia {
  mediaId: string;
  creativeId: string;
  distance: number;
}

export interface MediaLink {
  mediaId: string;
  creativeId: string;
  source: LinkSource;
  confidence: string;
}

// Everything the linker does for one Platform Media happens inside one transaction that holds the identity lock, so
// two workers cannot both create a Creative for the same picture.
export interface IdentityTransaction {
  getMedia(mediaId: string): Promise<MediaIdentity | null>;
  setPHash(mediaId: string, phash: string): Promise<void>;
  // The closest Platform Media that already belongs to a Creative, within maxDistance, ties broken by the oldest.
  findNearest(phash: string, maxDistance: number, excludeMediaId: string): Promise<NearestMedia | null>;
  createCreative(displayName: string): Promise<string>;
  // Replaces the Platform Media's current link and points platform_media.creative_id at the new Creative.
  linkMedia(link: MediaLink): Promise<void>;
}

export interface CreativeIdentityStore {
  // Platform Media that have a thumbnail URL and no pHash yet, in id order after `afterId`.
  listPending(afterId: string | null, limit: number): Promise<PendingMedia[]>;
  transaction<T>(work: (tx: IdentityTransaction) => Promise<T>): Promise<T>;
}

export type LinkOutcome =
  | { status: "missing" }
  | { status: "kept"; reason: "manual" | "enrichment" }
  | { status: "unchanged"; creativeId: string }
  | { status: "linked"; creativeId: string; distance: number }
  | { status: "created"; creativeId: string };
