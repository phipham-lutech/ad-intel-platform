import { Body, Controller, Inject, NotFoundException, Param, Query, UseInterceptors } from "@nestjs/common";

import { ATTRIBUTE_CODES } from "./attribute.errors";
import { AttributesService } from "./attributes.service";
import { CREATIVE_DETAIL_READER } from "./attributes.types";
import { CreativeAttributesUpdate } from "../../../openapi/contract/analytics.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { CreativeDetail, CreativeDetailQuery } from "../../../openapi/contract/evaluation.dto";
import { ClearsAnalyticsReads } from "../../analytics/analytics-read.module";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { CreativeDetailReader, Plain } from "./attributes.types";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { AccessContext } from "../../iam/rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("creatives")
@Controller("creatives")
export class CreativeAttributesController {
  constructor(
    private readonly attributes: AttributesService,
    @Inject(CREATIVE_DETAIL_READER) private readonly detail: CreativeDetailReader,
  ) {}

  @RequirePermission("creatives.view")
  @Endpoint.get(":id", {
    operationId: "getCreative",
    summary: "Creative with Attributes, Platform Media and Evaluations",
    response: CreativeDetail,
    params: ID_PARAM,
  })
  async get(
    @Param("id") id: string,
    @CurrentAccess() access: AccessContext,
    @Query() query: CreativeDetailQuery,
  ): Promise<Plain<CreativeDetail>> {
    await this.attributes.assertVisible(id, access.appScope);
    const detail = await this.detail.read(id, { scope: access.appScope, query });
    if (detail === null) throw new NotFoundException({ code: ATTRIBUTE_CODES.creativeNotFound });
    return detail;
  }

  @RequirePermission("creatives.edit_attributes")
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.put(":id/attributes", {
    operationId: "updateCreativeAttributes",
    summary: "Set manual Creative Attributes",
    response: CreativeDetail,
    params: ID_PARAM,
  })
  async update(
    @Param("id") id: string,
    @Body() body: CreativeAttributesUpdate,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<Plain<CreativeDetail>> {
    const { before, after } = await this.attributes.updateManual(id, body, {
      userId: access.userId,
      appScope: access.appScope,
    });
    audit({
      entityId: id,
      permission: "creatives.edit_attributes",
      before: { attributes: before },
      after: { attributes: after },
    });
    const detail = await this.detail.read(id, { scope: access.appScope, query: {} });
    if (detail === null) throw new NotFoundException({ code: ATTRIBUTE_CODES.creativeNotFound });
    return detail;
  }
}
