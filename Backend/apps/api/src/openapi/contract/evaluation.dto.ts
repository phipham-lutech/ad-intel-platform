import { ApiProperty, ApiPropertyOptional, OmitType } from "@nestjs/swagger";

import {
  COHORT_AGE_VALUES,
  cursorPage,
  dateProperty,
  dateTimeProperty,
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
import { DailyFigures } from "./report.dto";

import type { CohortAge, Label, Os, SortOrder } from "./common.dto";

const GATE_VALUES = ["g1_days", "g2_spend", "g3_installs", "g4_trust", "g5_stability"] as const;
const SCORE_COMPONENT_VALUES = ["rev", "acq", "conv", "ret", "stab", "trust"] as const;
const MEDIA_KIND_VALUES = ["video", "image", "playable"] as const;
const ATTRIBUTE_SOURCE_VALUES = ["manual", "enrichment", "naming", "ai"] as const;
const ATTRIBUTE_BASIS_VALUES = ["video_facts", "thumbnail", "text"] as const;
const CAMPAIGN_SORT_VALUES = ["spend", "cpi", "roas_d7", "score", "opportunity", "name"] as const;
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

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "68.50" })
  opportunity!: string | null;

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

  @ApiProperty({
    type: String,
    pattern: DECIMAL_PATTERN,
    nullable: true,
    description: "0-100, how worth it is to add budget. Null when there is no score.",
    example: "68.50",
  })
  opportunity!: string | null;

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

export class AttributeEvidence {
  @ApiProperty({
    type: "integer",
    minimum: 0,
    nullable: true,
    example: 400,
    description: "Moment of the fact in milliseconds from the start of the video; null when it has none",
  })
  at_ms!: number | null;

  @ApiProperty({ type: String, example: "Sudden slap between two men", description: "Words copied from the facts" })
  quote!: string;
}

export class CreativeDetailAttribute extends AttributeValue {
  @ApiProperty({
    enum: ATTRIBUTE_BASIS_VALUES,
    enumName: "AttributeBasis",
    nullable: true,
    example: "video_facts",
    description: "What an ai value was read from; thumbnail values are capped at 0.5. null for other sources",
  })
  basis!: (typeof ATTRIBUTE_BASIS_VALUES)[number] | null;

  @ApiProperty({
    type: () => AttributeEvidence,
    isArray: true,
    nullable: true,
    description: "What the ai value was based on, in video order; null for every other source",
  })
  evidence!: AttributeEvidence[] | null;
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

  @ApiProperty({
    type: () => Metric,
    description: "Hook views over impressions in percent (24.5 = 24.5%). Not pending and null without video",
  })
  hook_rate!: Metric;

  @ApiProperty({ type: () => Metric })
  impressions!: Metric;

  @ApiProperty({ type: () => Metric, description: "Link clicks over impressions, 0..1" })
  ctr!: Metric;

  @ApiProperty({ type: () => Metric })
  cpm!: Metric;

  @ApiProperty({ type: () => Metric, description: "Installs the Ad Platform reports (click-through + view-through)" })
  platform_installs!: Metric;

  @ApiProperty({ type: () => Metric, description: "Spend over the installs the Ad Platform reports" })
  platform_cpi!: Metric;

  @ApiProperty({ type: Number, example: 3, description: "Campaigns with Delivery of this Creative in the range" })
  campaign_count!: number;

  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    example: "2026-10-15",
    description: "First day with Delivery ever, not bound to the range",
  })
  first_delivery_date!: string | null;

  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    example: "2026-12-16",
    description: "Last day with Delivery ever, not bound to the range",
  })
  last_delivery_date!: string | null;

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

export class CreativeSummaryQuery extends OmitType(ScopeFilterQuery, ["cursor", "limit"] as const) {}

export class CreativeSummary {
  @ApiProperty({
    type: Number,
    example: 6885,
    description: "Creatives with Delivery in the range, each counted once over its Ad Platforms and Apps",
  })
  creatives!: number;

  @ApiProperty({ type: Number, example: 412, description: "Those with an Attribute whose effective source is AI" })
  with_ai_attributes!: number;

  @ApiProperty({
    type: Number,
    example: 2523,
    description: "Those delivered by two or more Campaigns in the range, over all Ad Platforms of the filter",
  })
  multi_campaign!: number;

  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    example: "2026-12-12",
    description: "Last day in the range with Delivery",
  })
  latest_delivery_date!: string | null;
}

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

export class CreativeCampaign {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "BS_AND_VN_AEO_1212" })
  name!: string;

  @platformProperty()
  platform!: string;

  @uuidProperty()
  app_id!: string;

  @ApiProperty({ type: String, nullable: true, example: "Bubble Shooter" })
  app_name!: string | null;

  @osProperty()
  os!: Os;

  @ApiProperty({ type: String, example: "ACTIVE" })
  status!: string;

  @decimalProperty("120.5000")
  spend!: string;

  @ApiProperty({ type: () => Metric })
  impressions!: Metric;
}

export class CreativeAd {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "120210000000000077" })
  external_id!: string;

  @ApiProperty({ type: String, example: "UGC hook question 9x16 v2 - ad 1" })
  name!: string;

  @ApiProperty({ type: String, example: "ACTIVE" })
  status!: string;

  @uuidProperty()
  campaign_id!: string;

  @ApiProperty({ type: String, example: "BS_AND_VN_AEO_1212" })
  campaign_name!: string;

  @decimalProperty("60.2500")
  spend!: string;
}

export class CreativeAiAnalysis {
  @ApiProperty({
    type: String,
    nullable: true,
    example: "gpt-5-mini",
    description: "null when the AI run of the analysis is no longer recorded",
  })
  model!: string | null;

  @dateTimeProperty("2026-12-15T06:08:58.320Z")
  analyzed_at!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: "Nữ chính bị tát giữa tiệc cưới, rồi tổng tài xuất hiện.",
    description: "At most two Vietnamese sentences the model wrote about the creative; null before prompt attrs-v2",
  })
  summary!: string | null;

  @ApiProperty({
    type: "object",
    additionalProperties: true,
    example: { prompt_version: "attrs-v2", applied_count: 2, queued_count: 1, discarded_count: 1 },
    description: "What the analysis recorded, as stored",
  })
  raw!: Record<string, unknown>;
}

export class PlatformHookRate {
  @platformProperty()
  platform!: string;

  @ApiProperty({ type: () => Metric, description: "Hook views over impressions of this Ad Platform, in percent" })
  hook_rate!: Metric;
}

export class CreativeDetail extends CreativeRow {
  @ApiProperty({ type: () => CreativeDetailAttribute, isArray: true })
  declare attributes: CreativeDetailAttribute[];

  @ApiProperty({
    type: String,
    format: "uri",
    nullable: true,
    example: "https://fb.me/example-preview",
    description: "The Ad Platform's preview page of an Ad that shows this Creative: a page to open, not a media file",
  })
  preview_url!: string | null;

  @ApiPropertyOptional({
    type: () => PlatformHookRate,
    isArray: true,
    description: "Per Ad Platform Hook Rate, only for a multi-platform Creative (its hook_rate is then null)",
  })
  hook_rate_by_platform?: PlatformHookRate[];

  @ApiProperty({
    type: () => PlatformMedia,
    isArray: true,
    description: "Newest first, by the time the system first saw the media",
  })
  platform_media!: PlatformMedia[];

  @ApiProperty({ type: () => EvaluationSummary, isArray: true, description: "One per Ad Platform and OS" })
  evaluations!: EvaluationSummary[];

  @ApiProperty({ type: () => CohortPoint, isArray: true })
  cohort_curve!: CohortPoint[];

  @ApiProperty({ type: () => VelocityPoint, isArray: true })
  velocity!: VelocityPoint[];

  @ApiProperty({ type: () => RecommendationRef, nullable: true })
  latest_recommendation!: RecommendationRef | null;

  @dateTimeProperty("2026-12-16T03:15:00.000Z", true)
  last_synced_at!: string | null;

  @ApiProperty({ type: () => DailyFigures, description: "Totals over the from/to range of the request" })
  delivery!: DailyFigures;

  @ApiProperty({ type: () => CreativeCampaign, isArray: true, description: "Highest Spend in the range first" })
  campaigns!: CreativeCampaign[];

  @ApiProperty({ type: () => CreativeAd, isArray: true, description: "At most 200, highest Spend in the range first" })
  ads!: CreativeAd[];

  @ApiProperty({ type: () => CreativeAiAnalysis, nullable: true })
  ai_analysis!: CreativeAiAnalysis | null;
}

export class CreativeDetailQuery {
  @ApiPropertyOptional({
    type: String,
    format: "date",
    example: "2026-11-13",
    description: "Start of the range of the figures. Default: 30 days ending today (UTC+7)",
  })
  from?: string;

  @ApiPropertyOptional({ type: String, format: "date", example: "2026-12-12", description: "Required with from" })
  to?: string;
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
