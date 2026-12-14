import { Inject, Injectable } from "@nestjs/common";

import { identityErrors } from "./identity.errors";
import { creativeIdSchema, mergeSchema, splitSchema } from "./identity.schemas";
import { CREATIVE_IDENTITY_REPOSITORY } from "./identity.types";
import { parseBody } from "../../iam/auth/auth.schemas";

import type { CreativeIdentityRepository, CreativeIdentityView } from "./identity.types";
import type { AccessContext } from "../../iam/rbac/access-context";

export interface MergeOutcome {
  creative: CreativeIdentityView;
  movedMediaIds: string[];
  removedCreativeIds: string[];
  retainedCreativeIds: string[];
  sourceIds: string[];
}

export interface SplitOutcome {
  creative: CreativeIdentityView;
  fromCreativeId: string;
  movedMediaIds: string[];
}

@Injectable()
export class CreativeIdentityService {
  constructor(@Inject(CREATIVE_IDENTITY_REPOSITORY) private readonly repository: CreativeIdentityRepository) {}

  async merge(access: AccessContext, rawBody: unknown): Promise<MergeOutcome> {
    const body = parseBody(mergeSchema, rawBody);
    const result = await this.repository.merge(access.appScope, {
      targetId: body.target_id,
      sourceIds: body.source_ids,
      actorId: access.userId,
    });
    if (result.status === "not_found") throw identityErrors.creativeNotFound();
    return {
      creative: result.creative,
      movedMediaIds: result.movedMediaIds,
      removedCreativeIds: result.removedCreativeIds,
      retainedCreativeIds: result.retainedCreativeIds,
      sourceIds: body.source_ids,
    };
  }

  async split(access: AccessContext, rawId: unknown, rawBody: unknown): Promise<SplitOutcome> {
    const creativeId = parseBody(creativeIdSchema, rawId);
    const body = parseBody(splitSchema, rawBody);
    const result = await this.repository.split(access.appScope, {
      creativeId,
      platformMediaIds: body.platform_media_ids,
      actorId: access.userId,
    });
    switch (result.status) {
      case "not_found":
        throw identityErrors.creativeNotFound();
      case "media_not_in_creative":
        throw identityErrors.mediaNotInCreative(result.mediaIds);
      case "would_empty_creative":
        throw identityErrors.splitEmptiesCreative();
      case "ok":
        return {
          creative: result.creative,
          fromCreativeId: result.fromCreativeId,
          movedMediaIds: body.platform_media_ids,
        };
    }
  }
}
