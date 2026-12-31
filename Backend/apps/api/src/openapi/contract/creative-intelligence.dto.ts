import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import {
  COHORT_AGE_VALUES,
  dateProperty,
  DECIMAL_PATTERN,
  decimalProperty,
  Metric,
  OS_VALUES,
  UUID_EXAMPLE,
  uuidProperty,
} from "./common.dto";

import type { CohortAge, Os } from "./common.dto";

export const RANKING_METRIC_VALUES = ["roas", "spend", "ipm", "ctr", "hook_rate"] as const;
export type RankingMetric = (typeof RANKING_METRIC_VALUES)[number];

const WINNING_STATUS_VALUES = ["ready", "insufficient"] as const;
const WINNING_REASON_VALUES = ["too_few_candidates", "hook_rate_needs_one_platform"] as const;
const COST_VERDICT_VALUES = ["cheaper", "similar", "pricier", "too_few"] as const;
const GROUP_VALUE_DESCRIPTION = "Catalog slug, a hook_seconds band (0-1 to 5+) or unknown when no value is trusted";

function metricProperty(description?: string): PropertyDecorator {
  return ApiProperty({ type: () => Metric, ...(description === undefined ? {} : { description }) });
}

export class AttributePerformanceQuery {
  @ApiProperty({ type: String, format: "date", example: "2026-11-18" })
  from!: string;

  @ApiProperty({ type: String, format: "date", example: "2026-12-17" })
  to!: string;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  app_id?: string;

  @ApiPropertyOptional({ enum: OS_VALUES, enumName: "Os" })
  os?: Os;

  @ApiPropertyOptional({ type: String, example: "meta", description: "Hook Rate is answered only with one platform" })
  platform?: string;

  @ApiPropertyOptional({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", default: "d7" })
  cohort_age?: CohortAge;

  @ApiPropertyOptional({ type: String, example: "hook_type", description: "Only the rows of this Creative Attribute" })
  attribute?: string;
}

export class AttributePerformanceScope {
  @ApiProperty({ type: String, format: "uuid", nullable: true, example: null })
  app_id!: string | null;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", nullable: true, example: "android" })
  os!: Os | null;

  @ApiProperty({ type: String, nullable: true, example: "meta" })
  platform!: string | null;

  @dateProperty("2026-11-18")
  from!: string;

  @dateProperty("2026-12-17")
  to!: string;

  @ApiProperty({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d7" })
  cohort_age!: CohortAge;

  @ApiProperty({ type: String, nullable: true, example: null })
  attribute!: string | null;
}

export class AttributeFigures {
  @ApiProperty({ type: Number, example: 5, description: "Distinct Creatives with Delivery in the group" })
  creatives!: number;

  @decimalProperty("900")
  spend_usd!: string;

  @ApiProperty({
    type: String,
    pattern: DECIMAL_PATTERN,
    nullable: true,
    example: "0.6",
    description: "Spend of the group over the Spend of the scope, 0..1; null when the scope spent nothing",
  })
  spend_share!: string | null;

  @ApiProperty({ type: Number, example: 300000 })
  impressions!: number;

  @metricProperty("Link clicks over impressions, 0..1")
  ctr!: Metric;

  @metricProperty()
  cpm!: Metric;

  @metricProperty("Attributed Installs of the Creatives with Cohort rows")
  attributed_installs!: Metric;

  @metricProperty("Spend of the Creatives with Cohort rows over their Attributed Installs")
  cpi!: Metric;

  @metricProperty()
  ipm!: Metric;

  @metricProperty("Counted Revenue at cohort_age over the Spend of the Creatives with Cohort rows; 1.0 is 100%")
  roas!: Metric;

  @metricProperty("Spend with Cohort rows over all Spend of the group, 0..1: how much of the Spend ROAS covers")
  roas_coverage!: Metric;

  @ApiProperty({
    type: () => Metric,
    nullable: true,
    description: "Hook views over impressions of the video Creatives in percent; null unless one platform is chosen",
  })
  hook_rate!: Metric | null;
}

export class AttributePerformanceRow extends AttributeFigures {
  @ApiProperty({ type: String, example: "hook_type" })
  attribute!: string;

  @ApiProperty({ type: String, example: "cliffhanger", description: GROUP_VALUE_DESCRIPTION })
  value!: string;
}

export class AttributePerformance {
  @ApiProperty({ type: () => AttributePerformanceScope })
  scope!: AttributePerformanceScope;

  @ApiProperty({ type: () => AttributeFigures })
  total!: AttributeFigures;

  @ApiProperty({
    type: () => AttributePerformanceRow,
    isArray: true,
    description: "Per Attribute, values by Spend; the rows of one Attribute add up to total",
  })
  items!: AttributePerformanceRow[];
}

export class WinningPatternQuery {
  @ApiProperty({ type: String, format: "date", example: "2026-11-18" })
  from!: string;

  @ApiProperty({ type: String, format: "date", example: "2026-12-17" })
  to!: string;

  @ApiPropertyOptional({ enum: RANKING_METRIC_VALUES, enumName: "RankingMetric", default: "roas" })
  ranking?: RankingMetric;

  @ApiPropertyOptional({
    type: String,
    pattern: DECIMAL_PATTERN,
    default: "100",
    description: "Spend in USD a Creative needs in the range to be a candidate",
  })
  min_spend?: string;

  @ApiPropertyOptional({
    type: String,
    example: "meta",
    description: "Only this Ad Platform; required for ranking=hook_rate",
  })
  platform?: string;

  @ApiPropertyOptional({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", default: "d7" })
  cohort_age?: CohortAge;
}

export class WinningValue {
  @ApiProperty({ type: String, example: "cliffhanger", description: GROUP_VALUE_DESCRIPTION })
  value!: string;

  @ApiProperty({ type: Number, example: 2 })
  top_count!: number;

  @ApiProperty({ type: Number, example: 3 })
  all_count!: number;

  @decimalProperty("0.666667")
  top_share!: string;

  @decimalProperty("0.25")
  all_share!: string;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "2.666667" })
  index!: string | null;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, example: "640", description: "Spend of the Top Creatives" })
  spend_usd!: string;

  @metricProperty("ROAS of the Top Creatives with the value")
  roas!: Metric;
}

export class WinningAttribute {
  @ApiProperty({ type: String, example: "hook_type" })
  attribute!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: "cliffhanger",
    description: "Highest top_share with index >= 1.2 and top_count >= 2; null when nothing stands out",
  })
  typical!: string | null;

  @ApiProperty({ type: () => WinningValue, isArray: true })
  values!: WinningValue[];
}

export class HookSpread {
  @ApiProperty({ type: Number, example: 2, description: "Creatives with a trusted hook_seconds" })
  creatives!: number;

  @decimalProperty("1.25", true)
  p25!: string | null;

  @decimalProperty("1.5", true)
  median!: string | null;

  @decimalProperty("1.75", true)
  p75!: string | null;
}

export class HookTiming {
  @ApiProperty({ type: () => HookSpread })
  top!: HookSpread;

  @ApiProperty({ type: () => HookSpread })
  all!: HookSpread;
}

export class TopCreative {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "DRAMA_cliffhanger_v3" })
  display_name!: string;

  @ApiProperty({ type: String, format: "uri", nullable: true, example: "https://cdn.example.com/thumbs/drama.jpg" })
  thumbnail_url!: string | null;

  @decimalProperty("1.62")
  metric!: string;

  @decimalProperty("420")
  spend_usd!: string;

  @metricProperty()
  roas!: Metric;
}

export class WinningPattern {
  @ApiProperty({ type: String, format: "uuid", example: UUID_EXAMPLE })
  app_id!: string;

  @ApiProperty({ enum: WINNING_STATUS_VALUES, enumName: "WinningPatternStatus", example: "ready" })
  status!: (typeof WINNING_STATUS_VALUES)[number];

  @ApiProperty({
    enum: WINNING_REASON_VALUES,
    enumName: "WinningPatternReason",
    nullable: true,
    example: null,
    description: "Why the status is insufficient",
  })
  reason!: (typeof WINNING_REASON_VALUES)[number] | null;

  @ApiProperty({ enum: RANKING_METRIC_VALUES, enumName: "RankingMetric", example: "roas" })
  ranking!: RankingMetric;

  @ApiProperty({ type: String, nullable: true, example: null })
  platform!: string | null;

  @dateProperty("2026-11-18")
  from!: string;

  @dateProperty("2026-12-17")
  to!: string;

  @decimalProperty("100")
  min_spend!: string;

  @ApiProperty({ type: Number, example: 12, description: "Creatives with min_spend and a known Ranking Metric" })
  candidates!: number;

  @ApiProperty({ type: Number, example: 3, description: "ceil(candidates / 4); 0 when insufficient" })
  top_n!: number;

  @ApiProperty({ type: () => WinningAttribute, isArray: true })
  attributes!: WinningAttribute[];

  @ApiProperty({ type: () => HookTiming })
  hook_timing!: HookTiming;

  @ApiProperty({ type: () => TopCreative, isArray: true, description: "The Top Creatives, best first, at most 100" })
  top_creatives!: TopCreative[];
}

export class CreativeCostQuery {
  @ApiProperty({ type: String, format: "date", example: "2026-12-18" })
  from!: string;

  @ApiProperty({ type: String, format: "date", example: "2026-12-31" })
  to!: string;

  @ApiPropertyOptional({
    type: String,
    example: "meta",
    description: "Ad Platform to compare on; the one with the most Spend of the App when absent",
  })
  platform?: string;

  @ApiPropertyOptional({
    type: String,
    pattern: DECIMAL_PATTERN,
    default: "20",
    description: "Spend in USD a Creative needs in the range to be compared",
  })
  min_spend?: string;
}

export class CreativeCostPlatform {
  @ApiProperty({ type: String, example: "meta" })
  platform!: string;

  @decimalProperty("5230")
  spend_usd!: string;
}

export class CreativeCostTotal {
  @decimalProperty("5230")
  spend_usd!: string;

  @metricProperty("Installs the Ad Platform reports, not Adjust")
  platform_installs!: Metric;

  @metricProperty("spend_usd / platform_installs, the level every kind and Creative is compared with")
  platform_cpi!: Metric;

  @ApiProperty({ type: Number, example: 148, description: "Creatives with Delivery" })
  creatives!: number;

  @ApiProperty({ type: Number, example: 46, description: "Creatives with Spend at or above min_spend" })
  compared!: number;
}

export class CreativeCostCoverage {
  @ApiProperty({ type: String, example: "hook_type" })
  attribute!: string;

  @ApiProperty({ type: Number, example: 31, description: "Compared Creatives with a trusted value" })
  labelled!: number;
}

export class CreativeCostItem {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, example: "Battery_Emoji_ASMR_9x16_v3" })
  display_name!: string;

  @ApiProperty({
    type: String,
    format: "uri",
    nullable: true,
    example: "https://cdn.example.com/thumbs/battery.jpg",
    description: "null when no thumbnail URL of the Creative still works",
  })
  thumbnail_url!: string | null;

  @decimalProperty("420.5")
  spend_usd!: string;

  @metricProperty()
  platform_installs!: Metric;

  @metricProperty()
  platform_cpi!: Metric;
}

export class CreativeCostGroup {
  @ApiProperty({ type: String, example: "hook_type" })
  attribute!: string;

  @ApiProperty({ type: String, example: "asmr", description: "Catalog slug or a hook_seconds band (0-1 to 5+)" })
  value!: string;

  @ApiProperty({ type: Number, example: 9 })
  creatives!: number;

  @ApiProperty({ type: Number, example: 7, description: "Creatives of the kind with a CPI below the App's" })
  cheaper!: number;

  @decimalProperty("1210")
  spend_usd!: string;

  @metricProperty()
  platform_installs!: Metric;

  @metricProperty()
  platform_cpi!: Metric;

  @decimalProperty("0.700029", true)
  ratio!: string | null;

  @ApiProperty({
    enum: COST_VERDICT_VALUES,
    enumName: "CreativeCostVerdict",
    example: "cheaper",
    description:
      "cheaper: ratio <= 0.9 and at least half of the Creatives below the App's CPI; pricier: ratio >= 1.1 and at " +
      "least half not below it, or Spend without an install; too_few: fewer Creatives than min_creatives",
  })
  verdict!: (typeof COST_VERDICT_VALUES)[number];

  @ApiProperty({ type: () => CreativeCostItem, isArray: true, description: "The cheapest of the kind, at most 3" })
  samples!: CreativeCostItem[];
}

export class CreativeCost {
  @ApiProperty({ type: String, format: "uuid", example: UUID_EXAMPLE })
  app_id!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: "meta",
    description: "The Ad Platform compared; null when the App has no Spend in the range",
  })
  platform!: string | null;

  @ApiProperty({ type: () => CreativeCostPlatform, isArray: true, description: "Ad Platforms with Spend, most first" })
  platforms!: CreativeCostPlatform[];

  @dateProperty("2026-12-18")
  from!: string;

  @dateProperty("2026-12-31")
  to!: string;

  @decimalProperty("20")
  min_spend!: string;

  @ApiProperty({ type: Number, example: 5, description: "Creatives a kind needs before it gets a verdict" })
  min_creatives!: number;

  @ApiProperty({ type: () => CreativeCostTotal })
  total!: CreativeCostTotal;

  @ApiProperty({ type: () => CreativeCostCoverage, isArray: true })
  coverage!: CreativeCostCoverage[];

  @ApiProperty({ type: () => CreativeCostGroup, isArray: true, description: "Kinds of Creative, cheaper ones first" })
  groups!: CreativeCostGroup[];

  @ApiProperty({ type: () => CreativeCostItem, isArray: true, description: "The Creatives with the lowest CPI" })
  creatives!: CreativeCostItem[];
}
