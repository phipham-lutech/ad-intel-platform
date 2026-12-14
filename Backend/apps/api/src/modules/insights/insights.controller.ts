import { Body, Controller, Param, Query } from "@nestjs/common";

import { InsightsService } from "./insights.service";
import { ContractTag, Endpoint } from "../../openapi/contract/endpoint";
import { InsightListQuery, InsightPage, Insight, InsightReview } from "../../openapi/contract/insights.contract";
import { Audit } from "../iam/audit/audit.context";
import { RequirePermission } from "../iam/rbac/access.decorators";
import { CurrentAccess } from "../iam/rbac/current-access";

import type { InsightBody, InsightPageBody } from "./insights.service";
import type { AuditRecorder } from "../iam/audit/audit.context";
import type { AccessContext } from "../iam/rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("insights")
@Controller()
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @RequirePermission("insights.view")
  @Endpoint.get("insights", { operationId: "listInsights", summary: "Insights", response: InsightPage })
  list(@Query() query: InsightListQuery, @CurrentAccess() access: AccessContext): Promise<InsightPageBody> {
    return this.insights.list(access, query);
  }

  @RequirePermission("insights.review")
  @Endpoint.patch("insights/:id", {
    operationId: "reviewInsight",
    summary: "Confirm or retire an Insight",
    response: Insight,
    params: ID_PARAM,
  })
  async review(
    @Param("id") id: string,
    @Body() body: InsightReview,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<InsightBody> {
    const outcome = await this.insights.review(access, id, body);
    audit({
      entityId: outcome.body.id,
      permission: "insights.review",
      before: { status: outcome.before },
      after: {
        status: outcome.body.status,
        reviewed_by: outcome.body.reviewed_by,
        reviewed_at: outcome.body.reviewed_at,
      },
    });
    return outcome.body;
  }
}
