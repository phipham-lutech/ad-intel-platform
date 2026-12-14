import { Body, Controller, Param } from "@nestjs/common";

import { RecommendationsService } from "./recommendations.service";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import {
  Recommendation,
  RecommendationDecision,
  RecommendationRequest,
} from "../../../openapi/contract/insights.contract";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { RecommendationBody } from "./recommendations.service";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { AccessContext } from "../../iam/rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("insights")
@Controller()
export class RecommendationsController {
  constructor(private readonly recommendations: RecommendationsService) {}

  @RequirePermission("campaigns.request_recommendation", "creatives.request_recommendation")
  @Endpoint.post("recommendations", {
    operationId: "requestRecommendation",
    summary: "Request a verified Recommendation for an Evaluation",
    response: Recommendation,
  })
  async requestRecommendation(
    @Body() body: RecommendationRequest,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<RecommendationBody> {
    const outcome = await this.recommendations.request(access, body);
    audit({ entityId: outcome.body.id, permission: outcome.permission });
    return outcome.body;
  }

  @RequirePermission("campaigns.request_recommendation", "creatives.request_recommendation")
  @Endpoint.patch("recommendations/:id", {
    operationId: "decideRecommendation",
    summary: "Accept or reject a Recommendation",
    response: Recommendation,
    params: ID_PARAM,
  })
  async decideRecommendation(
    @Param("id") id: string,
    @Body() body: RecommendationDecision,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<RecommendationBody> {
    const outcome = await this.recommendations.decide(access, id, body);
    audit({ entityId: outcome.body.id, permission: outcome.permission });
    return outcome.body;
  }
}
