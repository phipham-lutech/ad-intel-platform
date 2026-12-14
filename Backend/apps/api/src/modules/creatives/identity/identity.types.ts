import type { AppScope } from "../../iam/rbac/app-scope";

export const CREATIVE_IDENTITY_REPOSITORY = Symbol("CREATIVE_IDENTITY_REPOSITORY");

export type LinkSource = "enrichment" | "phash" | "manual";
export type MediaKind = "video" | "image" | "playable";

export interface IdentityMedia {
  id: string;
  platform: string;
  adAccountId: string;
  externalRef: string;
  kind: MediaKind;
  thumbnailUrl: string | null;
  linkSource: LinkSource;
  linkConfidence: string;
}

export interface IdentityAttribute {
  attribute: string;
  value: string;
  source: "manual" | "enrichment" | "naming" | "ai";
  confidence: string;
}

export interface CreativeIdentityView {
  id: string;
  displayName: string;
  media: IdentityMedia[];
  attributes: IdentityAttribute[];
}

export interface MergeInput {
  targetId: string;
  sourceIds: string[];
  actorId: string;
}

export type MergeResult =
  | {
      status: "ok";
      creative: CreativeIdentityView;
      movedMediaIds: string[];
      removedCreativeIds: string[];
      retainedCreativeIds: string[];
    }
  | { status: "not_found" };

export interface SplitInput {
  creativeId: string;
  platformMediaIds: string[];
  actorId: string;
}

export type SplitResult =
  | { status: "ok"; creative: CreativeIdentityView; fromCreativeId: string }
  | { status: "not_found" }
  | { status: "media_not_in_creative"; mediaIds: string[] }
  | { status: "would_empty_creative" };

// Both operations are atomic. A Creative the caller's App Scope does not fully cover is reported as not_found, so a
// scoped operator cannot probe for Creatives of other Apps.
export interface CreativeIdentityRepository {
  merge(scope: AppScope, input: MergeInput): Promise<MergeResult>;
  split(scope: AppScope, input: SplitInput): Promise<SplitResult>;
}
