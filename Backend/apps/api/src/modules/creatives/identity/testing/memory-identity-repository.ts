import { randomUUID } from "node:crypto";

import type { AppScope } from "../../../iam/rbac/app-scope";
import type {
  CreativeIdentityRepository,
  CreativeIdentityView,
  IdentityMedia,
  LinkSource,
  MergeInput,
  MergeResult,
  SplitInput,
  SplitResult,
} from "../identity.types";

export interface MemoryMedia extends IdentityMedia {
  creativeId: string;
  appId: string | null;
  decidedBy: string | null;
}

export class MemoryIdentityRepository implements CreativeIdentityRepository {
  readonly creatives = new Map<string, string>();
  readonly media = new Map<string, MemoryMedia>();
  // Creatives that facts or rollups still point at: a merge keeps them as empty Creatives.
  readonly referenced = new Set<string>();

  addCreative(displayName: string): string {
    const id = randomUUID();
    this.creatives.set(id, displayName);
    return id;
  }

  addMedia(
    creativeId: string,
    input: { externalRef: string; appId?: string | null; source?: LinkSource; platform?: string },
  ): string {
    const id = randomUUID();
    this.media.set(id, {
      id,
      creativeId,
      platform: input.platform ?? "meta",
      adAccountId: randomUUID(),
      externalRef: input.externalRef,
      kind: "image",
      thumbnailUrl: `https://cdn.example.com/${input.externalRef}.jpg`,
      linkSource: input.source ?? "phash",
      linkConfidence: "0.970",
      appId: input.appId ?? null,
      decidedBy: null,
    });
    return id;
  }

  creativeOf(mediaId: string): string | undefined {
    return this.media.get(mediaId)?.creativeId;
  }

  merge(scope: AppScope, input: MergeInput): Promise<MergeResult> {
    const requested = [input.targetId, ...input.sourceIds];
    if (!requested.every((id) => this.visible(scope, id))) return Promise.resolve({ status: "not_found" });
    const moved: string[] = [];
    for (const row of this.media.values()) {
      if (!input.sourceIds.includes(row.creativeId)) continue;
      row.creativeId = input.targetId;
      row.linkSource = "manual";
      row.linkConfidence = "1.000";
      row.decidedBy = input.actorId;
      moved.push(row.id);
    }
    const removed: string[] = [];
    const retained: string[] = [];
    for (const sourceId of input.sourceIds) {
      if (this.referenced.has(sourceId)) {
        retained.push(sourceId);
      } else {
        this.creatives.delete(sourceId);
        removed.push(sourceId);
      }
    }
    return Promise.resolve({
      status: "ok",
      creative: this.view(input.targetId),
      movedMediaIds: moved,
      removedCreativeIds: removed,
      retainedCreativeIds: retained,
    });
  }

  split(scope: AppScope, input: SplitInput): Promise<SplitResult> {
    if (!this.visible(scope, input.creativeId)) return Promise.resolve({ status: "not_found" });
    const owned = [...this.media.values()].filter((row) => row.creativeId === input.creativeId);
    const foreign = input.platformMediaIds.filter((id) => !owned.some((row) => row.id === id));
    if (foreign.length > 0) return Promise.resolve({ status: "media_not_in_creative", mediaIds: foreign });
    if (owned.length === input.platformMediaIds.length) return Promise.resolve({ status: "would_empty_creative" });
    const first = owned.find((row) => input.platformMediaIds.includes(row.id));
    const newId = this.addCreative(first?.externalRef ?? "split creative");
    for (const id of input.platformMediaIds) {
      const row = this.media.get(id);
      if (!row) continue;
      row.creativeId = newId;
      row.linkSource = "manual";
      row.linkConfidence = "1.000";
      row.decidedBy = input.actorId;
    }
    return Promise.resolve({ status: "ok", creative: this.view(newId), fromCreativeId: input.creativeId });
  }

  private visible(scope: AppScope, creativeId: string): boolean {
    if (!this.creatives.has(creativeId)) return false;
    if (scope.isAll) return true;
    const apps = [...this.media.values()].filter((row) => row.creativeId === creativeId).map((row) => row.appId);
    return apps.some((appId) => scope.allows(appId)) && apps.every((appId) => scope.allows(appId));
  }

  private view(creativeId: string): CreativeIdentityView {
    return {
      id: creativeId,
      displayName: this.creatives.get(creativeId) ?? "",
      media: [...this.media.values()].filter((row) => row.creativeId === creativeId),
      attributes: [],
    };
  }
}
