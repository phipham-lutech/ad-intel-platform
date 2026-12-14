import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import {
  COHORT_AGE_VALUES,
  cursorPage,
  dateProperty,
  DECIMAL_PATTERN,
  decimalProperty,
  LABEL_VALUES,
  labelProperty,
  Metric,
  OS_VALUES,
  osProperty,
  platformProperty,
  ScopeFilterQuery,
  SORT_ORDER_VALUES,
  UUID_EXAMPLE,
  uuidProperty,
} from "./common.dto";

import type { CohortAge, Label, Os, SortOrder } from "./common.dto";

const GATE_VALUES = ["g1_days", "g2_spend", "g3_installs", "g4_trust", "g5_stability"] as const;
const SCORE_COMPONENT_VALUES = ["rev", "acq", "conv", "ret", "stab", "trust"] as const;
const MEDIA_KIND_VALUES = ["video", "image", "playable"] as const;
const ATTRIBUTE_SOURCE_VALUES = ["manual", "enrichment", "naming", "ai"] as const;
const CAMPAIGN_SORT_VALUES = ["spend", "cpi", "roas_d7", "score", "name"] as const;
const CREATIVE_SORT_VALUES = ["spend", "ipm", "hook_rate", "score", "name"] as const;

export type MediaKind = (typeof MEDIA_KIND_VALUES)[number];
export type AttributeSource = (typeof ATTRIBUTE_SOURCE_VALUES)[number];

export class GateResult {
  @ApiProperty({ enum: GATE_VALUES, enumName: "Gate", example: "g2_spend" })
  gate!: (typeof GATE_VALUES)[number];

  @ApiProperty({ type: Boolean, example: true })
  passed!: boolean;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "3120.4500" })
  observed!: string | null;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "2500" })
  threshold!: string | null;
}

export class ScoreComponent {
  @ApiProperty({ enum: SCORE_COMPONENT_VALUES, enumName: "ScoreComponentKey", example: "rev" })
  component!: (typeof SCORE_COMPONENT_VALUES)[number];

  @decimalProperty("0.35")
  weight!: string;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "81.5" })
  percentile!: string | null;
}

export class CohortPoint {
  @ApiProperty({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  age!: CohortAge;

  @ApiProperty({ type: () => Metric })
  roas!: Metric;

  @ApiProperty({ type: () => Metric })
  ltv!: Metric;
}

export class VelocityPoint {
  @dateProperty()
  date!: string;

  @ApiProperty({ enum: ["roas_d7", "ipm"], enumName: "VelocityMetric", example: "roas_d7" })
  metric!: "roas_d7" | "ipm";

  @ApiProperty({ type: () => Metric })
  value!: Metric;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "0.0120" })
  velocity!: string | null;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "-0.0030" })
  acceleration!: string | null;
}

export class EvaluationSummary {
  @uuidProperty()
  id!: string;

  @dateProperty()
  eval_date!: string;

  @platformProperty()
  platform!: string;

  @osProperty()
  os!: Os;

  @ApiProperty({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  cohort_age!: CohortAge;

  @uuidProperty()
  formula_version_id!: string;

  @ApiProperty({ type: Number, example: 18 })
  peer_size!: number;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "74.20" })
  score!: string | null;

  @labelProperty()
  label!: Label;

  @decimalProperty("91.4", true)
  data_trust!: string | null;

  @ApiProperty({ type: Boolean, example: false })
  platform_only!: boolean;

  @ApiProperty({ type: () => GateResult, isArray: true })
  gates!: GateResult[];

  @ApiProperty({ type: () => ScoreComponent, isArray: true })
  score_breakdown!: ScoreComponent[];
}

export class CampaignRow {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "BS_AND_VN_AEO_1212" })
  name!: string;

  @platformProperty()
  platform!: string;

  @osProperty()
  os!: Os;

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: UUID_EXAMPLE })
  app_id!: string | null;

  @ApiProperty({ type: String, nullable: true, example: "Bubble Shooter" })
  app_name!: string | null;

  @decimalProperty("3120.4500")
  spend!: string;

  @ApiProperty({ type: () => Metric })
  cpi!: Metric;

  @ApiProperty({ type: () => Metric })
  roas_d7!: Metric;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "74.20" })
  score!: string | null;

  @ApiProperty({ type: () => GateResult, isArray: true })
  gates!: GateResult[];

  @labelProperty(true)
  label!: Label | null;

  @ApiProperty({ type: Boolean, example: false })
  platform_only!: boolean;
}

export const CampaignPage = cursorPage(CampaignRow, "CampaignPage");

export class CampaignListQuery extends ScopeFilterQuery {
  @ApiPropertyOptional({ enum: LABEL_VALUES, enumName: "Label" })
  label?: Label;

  @ApiPropertyOptional({ type: String, description: "Case-insensitive name search" })
  q?: string;

  @ApiPropertyOptional({ enum: CAMPAIGN_SORT_VALUES, enumName: "CampaignSort", default: "spend" })
  sort?: (typeof CAMPAIGN_SORT_VALUES)[number];

  @ApiPropertyOptional({ enum: SORT_ORDER_VALUES, enumName: "SortOrder", default: "desc" })
  order?: SortOrder;
}

export class AttributeValue {
  @ApiProperty({ type: String, example: "hook_type" })
  attribute!: string;

  @ApiProperty({ type: String, example: "question" })
  value!: string;

  @ApiProperty({ enum: ATTRIBUTE_SOURCE_VALUES, enumName: "AttributeSource", example: "naming" })
  source!: AttributeSource;

  @decimalProperty("0.950")
  confidence!: string;
}

export class CreativeRow {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "UGC hook question 9x16 v2" })
  display_name!: string;

  @ApiProperty({ enum: MEDIA_KIND_VALUES, enumName: "MediaKind", example: "video" })
  kind!: MediaKind;

  @ApiProperty({ type: String, format: "uri", nullable: true, example: "https://cdn.example.com/thumbs/ugc-q.jpg" })
  thumbnail_url!: string | null;

  @ApiProperty({ type: String, isArray: true, example: ["meta", "tiktok"] })
  platforms!: string[];

  @decimalProperty("842.1000")
  spend!: string;

  @ApiProperty({ type: () => Metric })
  ipm!: Metric;

  @ApiProperty({ type: () => Metric })
  hook_rate!: Metric;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "68.00" })
  score!: string | null;

  @labelProperty(true)
  label!: Label | null;

  @ApiProperty({ type: Boolean, example: true })
  platform_only!: boolean;

  @ApiProperty({ type: () => AttributeValue, isArray: true })
  attributes!: AttributeValue[];
}

export const CreativePage = cursorPage(CreativeRow, "CreativePage");

export class CreativeListQuery extends ScopeFilterQuery {
  @ApiPropertyOptional({ enum: LABEL_VALUES, enumName: "Label" })
  label?: Label;

  @ApiPropertyOptional({ type: String, example: "hook_type" })
  attribute?: string;

  @ApiPropertyOptional({ type: String, example: "question" })
  attribute_value?: string;

  @ApiPropertyOptional({
    type: Boolean,
    deprecated: true,
    // Contract v1 of data-core cannot express this filter yet, so the api refuses true.
    description: "Not served yet: true answers 400 VALIDATION_FAILED",
  })
  missing_attributes?: boolean;

  @ApiPropertyOptional({ type: String })
  q?: string;

  @ApiPropertyOptional({ enum: CREATIVE_SORT_VALUES, enumName: "CreativeSort", default: "spend" })
  sort?: (typeof CREATIVE_SORT_VALUES)[number];

  @ApiPropertyOptional({ enum: SORT_ORDER_VALUES, enumName: "SortOrder", default: "desc" })
  order?: SortOrder;
}

export class PlatformMedia {
  @uuidProperty()
  id!: string;

  @platformProperty()
  platform!: string;

  @uuidProperty()
  ad_account_id!: string;

  @ApiProperty({ type: String, example: "120210000000000001" })
  external_ref!: string;

  @ApiProperty({ enum: MEDIA_KIND_VALUES, enumName: "MediaKind", example: "video" })
  kind!: MediaKind;

  @ApiProperty({ type: String, format: "uri", nullable: true, example: "https://cdn.example.com/thumbs/ugc-q.jpg" })
  thumbnail_url!: string | null;

  @ApiProperty({ enum: ["enrichment", "phash", "manual"], enumName: "CreativeLinkSource", example: "phash" })
  link_source!: "enrichment" | "phash" | "manual";

  @decimalProperty("0.970")
  link_confidence!: string;
}

export class RecommendationRef {
  @uuidProperty()
  id!: string;

  @ApiProperty({
    enum: ["scale", "hold", "cut", "refresh_creative", "insufficient_evidence"],
    enumName: "Verdict",
    example: "hold",
  })
  verdict!: "scale" | "hold" | "cut" | "refresh_creative" | "insufficient_evidence";

  @ApiProperty({ enum: ["shown", "accepted", "rejected"], enumName: "RecommendationStatus", example: "shown" })
  status!: "shown" | "accepted" | "rejected";
}

export class CampaignDetail extends CampaignRow {
  @uuidProperty()
  ad_account_id!: string;

  @ApiProperty({ type: String, example: "120210000000000042" })
  external_id!: string;

  @ApiProperty({ type: String, example: "ACTIVE" })
  status!: string;

  @ApiProperty({ type: () => EvaluationSummary, nullable: true })
  evaluation!: EvaluationSummary | null;

  @ApiProperty({ type: () => CohortPoint, isArray: true })
  cohort_curve!: CohortPoint[];

  @ApiProperty({ type: () => VelocityPoint, isArray: true })
  velocity!: VelocityPoint[];

  @ApiProperty({ type: () => CreativeRow, isArray: true })
  creatives!: CreativeRow[];

  @ApiProperty({ type: () => RecommendationRef, nullable: true })
  latest_recommendation!: RecommendationRef | null;
}

export class CreativeDetail extends CreativeRow {
  @ApiProperty({
    type: String,
    format: "uri",
    nullable: true,
    example: "https://fb.me/example-preview",
    description: "The Ad Platform's preview page of an Ad that shows this Creative: a page to open, not a media file",
  })
  preview_url!: string | null;

  @ApiProperty({ type: () => PlatformMedia, isArray: true })
  platform_media!: PlatformMedia[];

  @ApiProperty({ type: () => EvaluationSummary, isArray: true, description: "One per Ad Platform and OS" })
  evaluations!: EvaluationSummary[];

  @ApiProperty({ type: () => CohortPoint, isArray: true })
  cohort_curve!: CohortPoint[];

  @ApiProperty({ type: () => VelocityPoint, isArray: true })
  velocity!: VelocityPoint[];

  @ApiProperty({ type: () => RecommendationRef, nullable: true })
  latest_recommendation!: RecommendationRef | null;
}

export class OverviewQuery {
  @ApiPropertyOptional({ type: String, format: "uuid" })
  app?: string;

  @ApiPropertyOptional({ enum: [...OS_VALUES, "all"], enumName: "OsFilter", default: "all" })
  os?: Os | "all";

  @ApiPropertyOptional({ type: String, example: "meta" })
  platform?: string;

  @ApiProperty({ type: String, format: "date", example: "2026-11-13" })
  from!: string;

  @ApiProperty({ type: String, format: "date", example: "2026-12-12" })
  to!: string;
}

export class OverviewKpis {
  @decimalProperty("48210.5500")
  spend!: string;

  @ApiProperty({ type: () => Metric })
  installs!: Metric;

  @ApiProperty({ type: () => Metric })
  cpi!: Metric;

  @ApiProperty({ type: () => Metric })
  roas_d7!: Metric;

  @ApiProperty({ type: Number, example: 12 })
  winners!: number;

  @decimalProperty("91.4", true)
  data_trust!: string | null;
}

export class OverviewDailyPoint {
  @dateProperty()
  date!: string;

  @decimalProperty("1620.3300")
  spend!: string;

  @ApiProperty({ type: () => Metric })
  roas_d7!: Metric;
}

export class PlatformSpend {
  @platformProperty()
  platform!: string;

  @decimalProperty("30120.1000")
  spend!: string;
}

export class LabelChange {
  @ApiProperty({ enum: ["campaign", "creative"], enumName: "EvaluationLevel", example: "campaign" })
  level!: "campaign" | "creative";

  @uuidProperty()
  subject_id!: string;

  @ApiProperty({ type: String, example: "BS_AND_VN_AEO_1212" })
  name!: string;

  @labelProperty(true)
  from_label!: Label | null;

  @labelProperty()
  to_label!: Label;

  @dateProperty()
  changed_on!: string;
}

export class Overview {
  @ApiProperty({ type: () => OverviewKpis })
  kpis!: OverviewKpis;

  @ApiProperty({ type: () => OverviewDailyPoint, isArray: true })
  daily!: OverviewDailyPoint[];

  @ApiProperty({ type: () => PlatformSpend, isArray: true })
  by_platform!: PlatformSpend[];

  @ApiProperty({ type: () => LabelChange, isArray: true })
  recent_label_changes!: LabelChange[];
}
