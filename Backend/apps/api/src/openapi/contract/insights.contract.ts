import { Body, Controller, Param, Query } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import {
  COHORT_AGE_VALUES,
  CursorQuery,
  cursorPage,
  dateProperty,
  dateTimeProperty,
  decimalProperty,
  itemList,
  OS_VALUES,
  osProperty,
  platformProperty,
  UUID_EXAMPLE,
  uuidProperty,
} from "./common.dto";
import { ContractTag, Endpoint, notImplemented } from "./endpoint";
import { RequirePermission } from "../../modules/iam/rbac/access.decorators";

import type { CohortAge, CursorPage, ItemList, Os } from "./common.dto";

const INSIGHT_STATUS_VALUES = ["proposed", "confirmed", "retired"] as const;
const LIFT_BASIS_VALUES = ["mmp", "platform_only"] as const;
const VERDICT_VALUES = ["scale", "hold", "cut", "refresh_creative", "insufficient_evidence"] as const;
const VERIFIER_RESULT_VALUES = ["passed", "rejected"] as const;
const ID_PARAM = { id: { format: "uuid" as const } };

type InsightStatus = (typeof INSIGHT_STATUS_VALUES)[number];

export class InsightScope {
  @ApiProperty({ type: String, format: "uuid", nullable: true, example: UUID_EXAMPLE })
  app_id!: string | null;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", nullable: true, example: "android" })
  os!: Os | null;

  @ApiProperty({ type: String, nullable: true, example: "meta" })
  platform!: string | null;
}

export class Insight {
  @uuidProperty()
  id!: string;

  @ApiProperty({ enum: INSIGHT_STATUS_VALUES, enumName: "InsightStatus", example: "proposed" })
  status!: InsightStatus;

  @ApiProperty({ type: () => InsightScope })
  scope!: InsightScope;

  @ApiProperty({ type: String, pattern: "^[A-Z][A-Z0-9_]*$", example: "ATTRIBUTE_LIFT_HIGH" })
  statement_code!: string;

  @ApiProperty({
    type: "object",
    additionalProperties: true,
    example: { attribute: "hook_type", value: "question", lift: "1.42" },
  })
  params!: Record<string, unknown>;

  @ApiProperty({ type: String, format: "uuid", isArray: true, example: [UUID_EXAMPLE] })
  evidence_lift_ids!: string[];

  @ApiProperty({ type: String, nullable: true, example: "Hook dạng câu hỏi có Win Rate cao hơn 1,42 lần." })
  ai_text_vi!: string | null;

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: null })
  reviewed_by!: string | null;

  @dateTimeProperty(undefined, true)
  reviewed_at!: string | null;

  @dateTimeProperty()
  created_at!: string;
}

export const InsightPage = cursorPage(Insight, "InsightPage");

export class InsightListQuery extends CursorQuery {
  @ApiPropertyOptional({ enum: INSIGHT_STATUS_VALUES, enumName: "InsightStatus" })
  status?: InsightStatus;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  app_id?: string;
}

export class InsightReview {
  @ApiProperty({ enum: ["confirmed", "retired"], enumName: "InsightReviewStatus", example: "confirmed" })
  status!: "confirmed" | "retired";
}

export class LiftRow {
  @uuidProperty()
  id!: string;

  @dateProperty()
  computed_on!: string;

  @ApiProperty({ enum: LIFT_BASIS_VALUES, enumName: "LiftBasis", example: "mmp" })
  basis!: (typeof LIFT_BASIS_VALUES)[number];

  @uuidProperty()
  app_id!: string;

  @osProperty()
  os!: Os;

  @platformProperty()
  platform!: string;

  @ApiProperty({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  cohort_age!: CohortAge;

  @ApiProperty({ type: String, example: "hook_type" })
  attribute!: string;

  @ApiProperty({ type: String, example: "question" })
  value!: string;

  @ApiProperty({ type: Number, example: 34 })
  with_n!: number;

  @ApiProperty({ type: Number, example: 112 })
  without_n!: number;

  @decimalProperty("0.3235")
  win_rate_with!: string;

  @decimalProperty("0.2277")
  win_rate_without!: string;

  @decimalProperty("1.4207")
  lift!: string;

  @decimalProperty("1.0512")
  ci_low!: string;

  @decimalProperty("1.9204")
  ci_high!: string;
}

export const LiftList = itemList(LiftRow, "LiftList");

export class LiftQuery {
  @ApiPropertyOptional({ type: String, format: "uuid" })
  app_id?: string;

  @ApiPropertyOptional({ enum: OS_VALUES, enumName: "Os" })
  os?: Os;

  @ApiPropertyOptional({ type: String, example: "meta" })
  platform?: string;

  @ApiPropertyOptional({ enum: LIFT_BASIS_VALUES, enumName: "LiftBasis", default: "mmp" })
  basis?: (typeof LIFT_BASIS_VALUES)[number];

  @ApiPropertyOptional({ type: String, example: "hook_type" })
  attribute?: string;
}

export class EvidencedText {
  @ApiProperty({ type: String, example: "ROAS D7 đạt 0,42, cao hơn 81% Peer Group." })
  text_vi!: string;

  @ApiProperty({ type: String, isArray: true, example: ["E1", "E3"] })
  evidence_ids!: string[];
}

export class RecommendedAction {
  @ApiProperty({ type: String, example: "increase_budget_20" })
  action!: string;

  @ApiProperty({ type: String, isArray: true, example: ["E1"] })
  evidence_ids!: string[];
}

export class Recommendation {
  @uuidProperty()
  id!: string;

  @uuidProperty()
  evaluation_id!: string;

  @ApiProperty({ enum: VERDICT_VALUES, enumName: "Verdict", example: "hold" })
  verdict!: (typeof VERDICT_VALUES)[number];

  @ApiProperty({ enum: VERIFIER_RESULT_VALUES, enumName: "VerifierResult", example: "passed" })
  verifier_result!: (typeof VERIFIER_RESULT_VALUES)[number];

  @ApiProperty({ type: () => EvidencedText, isArray: true })
  claims!: EvidencedText[];

  @ApiProperty({ type: () => EvidencedText, isArray: true })
  counter_evidence!: EvidencedText[];

  @ApiProperty({ type: () => RecommendedAction, isArray: true })
  actions!: RecommendedAction[];

  @ApiProperty({ enum: ["shown", "accepted", "rejected"], enumName: "RecommendationStatus", example: "shown" })
  status!: "shown" | "accepted" | "rejected";

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: null })
  decided_by!: string | null;

  @dateTimeProperty()
  created_at!: string;
}

export class RecommendationRequest {
  @uuidProperty()
  evaluation_id!: string;
}

export class RecommendationDecision {
  @ApiProperty({ enum: ["accepted", "rejected"], enumName: "RecommendationDecisionStatus", example: "accepted" })
  status!: "accepted" | "rejected";
}

@ContractTag("insights")
@Controller()
export class InsightsContractController {
  @RequirePermission("insights.view")
  @Endpoint.get("insights", { operationId: "listInsights", summary: "Insights", response: InsightPage })
  listInsights(@Query() query: InsightListQuery): CursorPage<Insight> {
    return notImplemented({ query });
  }

  @RequirePermission("insights.review")
  @Endpoint.patch("insights/:id", {
    operationId: "reviewInsight",
    summary: "Confirm or retire an Insight",
    response: Insight,
    params: ID_PARAM,
  })
  reviewInsight(@Param("id") id: string, @Body() body: InsightReview): Insight {
    return notImplemented({ id, body });
  }

  @RequirePermission("insights.view")
  @Endpoint.get("lift", { operationId: "listLift", summary: "Lift per Attribute value", response: LiftList })
  listLift(@Query() query: LiftQuery): ItemList<LiftRow> {
    return notImplemented({ query });
  }

  @RequirePermission("campaigns.request_recommendation", "creatives.request_recommendation")
  @Endpoint.post("recommendations", {
    operationId: "requestRecommendation",
    summary: "Request a verified Recommendation for an Evaluation",
    response: Recommendation,
  })
  requestRecommendation(@Body() body: RecommendationRequest): Recommendation {
    return notImplemented({ body });
  }

  @RequirePermission("campaigns.request_recommendation", "creatives.request_recommendation")
  @Endpoint.patch("recommendations/:id", {
    operationId: "decideRecommendation",
    summary: "Accept or reject a Recommendation",
    response: Recommendation,
    params: ID_PARAM,
  })
  decideRecommendation(@Param("id") id: string, @Body() body: RecommendationDecision): Recommendation {
    return notImplemented({ id, body });
  }
}
