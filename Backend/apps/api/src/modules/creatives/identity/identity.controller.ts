import { Body, Controller, HttpStatus, Param, UseInterceptors } from "@nestjs/common";

import { toCreativeDetail } from "./identity.presenter";
import { CreativeIdentityService } from "./identity.service";
import { CreativeMergeRequest, CreativeSplitRequest } from "../../../openapi/contract/analytics.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { CreativeDetail } from "../../../openapi/contract/evaluation.dto";
import { ClearsAnalyticsReads } from "../../analytics/analytics-read.module";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { CreativeDetailBody } from "./identity.presenter";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { AccessContext } from "../../iam/rbac/access-context";

const PERMISSION = "creatives.merge_split";
const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("creatives")
@Controller("creatives")
export class CreativeIdentityController {
  constructor(private readonly identity: CreativeIdentityService) {}

  @RequirePermission(PERMISSION)
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.post("merge", {
    operationId: "mergeCreatives",
    summary: "Merge Creatives into one Creative Identity",
    response: CreativeDetail,
    status: HttpStatus.OK,
  })
  async merge(
    @CurrentAccess() access: AccessContext,
    @Body() body: CreativeMergeRequest,
    @Audit() audit: AuditRecorder,
  ): Promise<CreativeDetailBody> {
    const outcome = await this.identity.merge(access, body);
    audit({
      permission: PERMISSION,
      entityType: "creatives",
      entityId: outcome.creative.id,
      before: { source_ids: outcome.sourceIds },
      after: {
        target_id: outcome.creative.id,
        moved_platform_media_ids: outcome.movedMediaIds,
        removed_creative_ids: outcome.removedCreativeIds,
        retained_creative_ids: outcome.retainedCreativeIds,
      },
    });
    return toCreativeDetail(outcome.creative);
  }

  @RequirePermission(PERMISSION)
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.post(":id/split", {
    operationId: "splitCreative",
    summary: "Move Platform Media to a new Creative",
    response: CreativeDetail,
    params: ID_PARAM,
  })
  async split(
    @CurrentAccess() access: AccessContext,
    @Param("id") id: string,
    @Body() body: CreativeSplitRequest,
    @Audit() audit: AuditRecorder,
  ): Promise<CreativeDetailBody> {
    const outcome = await this.identity.split(access, id, body);
    audit({
      permission: PERMISSION,
      entityType: "creatives",
      entityId: outcome.fromCreativeId,
      before: { creative_id: outcome.fromCreativeId },
      after: { new_creative_id: outcome.creative.id, moved_platform_media_ids: outcome.movedMediaIds },
    });
    return toCreativeDetail(outcome.creative);
  }
}
