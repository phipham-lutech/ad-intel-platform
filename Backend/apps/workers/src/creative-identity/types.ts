export type LinkSource = "enrichment" | "phash" | "manual";

export interface PendingMedia {
  id: string;
  thumbnailUrl: string;
  // Failures already recorded for this thumbnail URL; 0 once structure sync stores a different URL.
  attempts: number;
}

export interface HashFailure {
  mediaId: string;
  thumbnailUrl: string;
  attempts: number;
  // When the media is pending again; null keeps it out until its thumbnail URL changes.
  retryAt: Date | null;
  error: string;
}

export interface MediaIdentity {
  id: string;
  externalRef: string;
  // The name a new Creative takes: the oldest Ad that shows the media and has a name of its own, else the platform's
  // media id.
  displayName: string;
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
  // Platform Media that have a thumbnail URL and no pHash yet, in id order after `afterId`, leaving out those whose
  // recorded failure for the current thumbnail URL is permanent or not due for a retry at `now`.
  listPending(afterId: string | null, limit: number, now: Date): Promise<PendingMedia[]>;
  recordFailure(failure: HashFailure): Promise<void>;
  transaction<T>(work: (tx: IdentityTransaction) => Promise<T>): Promise<T>;
}

export type LinkOutcome =
  | { status: "missing" }
  | { status: "kept"; reason: "manual" | "enrichment" }
  | { status: "unchanged"; creativeId: string }
  | { status: "linked"; creativeId: string; distance: number }
  | { status: "created"; creativeId: string };
