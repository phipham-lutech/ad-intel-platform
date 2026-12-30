import { ApiProperty } from "@nestjs/swagger";

import { COHORT_AGE_VALUES, dateProperty, dateTimeProperty, decimalProperty, Metric } from "./common.dto";

import type { CohortAge } from "./common.dto";

const MONEY_DESCRIPTION = "USD; ad + iap + sub = counted (ADR 0012)";
const ROAS_DESCRIPTION = "Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%";

export class RevenueSplit {
  @ApiProperty({ type: () => Metric })
  ad!: Metric;

  @ApiProperty({ type: () => Metric })
  iap!: Metric;

  @ApiProperty({ type: () => Metric })
  sub!: Metric;

  @ApiProperty({ type: () => Metric })
  counted!: Metric;
}

export class DataFreshness {
  @dateTimeProperty("2026-12-16T03:15:00.000Z", true)
  delivery_synced_at!: string | null;

  @dateTimeProperty("2026-12-16T02:00:00.000Z", true)
  cohort_synced_at!: string | null;
}

// The figures a day and a country share. Spend differs: a day always knows its Spend, a country waits for its own pull.
abstract class ReportFigures {
  @ApiProperty({ type: () => Metric })
  impressions!: Metric;

  @ApiProperty({ type: () => Metric })
  link_clicks!: Metric;

  @ApiProperty({ type: () => Metric })
  cpm!: Metric;

  @ApiProperty({ type: () => Metric, description: "Link clicks over impressions, 0..1" })
  ctr!: Metric;

  @ApiProperty({ type: () => Metric, description: "Attributed Installs from Adjust" })
  installs!: Metric;

  @ApiProperty({ type: () => Metric, description: "Installs the Ad Platform reports (click-through + view-through)" })
  platform_installs!: Metric;

  @ApiProperty({ type: () => Metric })
  cpi!: Metric;

  @ApiProperty({ type: () => RevenueSplit, description: `Cohort revenue at d0. ${MONEY_DESCRIPTION}` })
  revenue_d0!: RevenueSplit;

  @ApiProperty({ type: () => RevenueSplit, description: ROAS_DESCRIPTION })
  roas_d0!: RevenueSplit;

  @ApiProperty({
    type: () => RevenueSplit,
    description: `Oldest Cohort Age reached with data per install day. ${MONEY_DESCRIPTION}`,
  })
  revenue_dn!: RevenueSplit;

  @ApiProperty({ type: () => RevenueSplit, description: ROAS_DESCRIPTION })
  roas_dn!: RevenueSplit;
}

export class CountryFigures extends ReportFigures {
  @ApiProperty({
    type: () => Metric,
    description: "USD over the days delivery_coverage counts as pulled. Pending, never zero, when none is",
  })
  spend!: Metric;
}

export class DailyFigures extends ReportFigures {
  @decimalProperty("320.4500")
  spend!: string;

  @ApiProperty({ type: () => Metric })
  cpc!: Metric;

  @ApiProperty({ type: () => Metric })
  ipm!: Metric;

  @ApiProperty({ type: () => Metric, description: "Spend over the installs the Ad Platform reports" })
  platform_cpi!: Metric;

  @ApiProperty({
    type: () => Metric,
    description: "Hook views over impressions, 0..1. Not pending and null for a Creative without video",
  })
  hook_rate!: Metric;

  @ApiProperty({
    enum: COHORT_AGE_VALUES,
    enumName: "CohortAge",
    nullable: true,
    example: "d7",
    description: "The Cohort Age revenue_dn of this day was read at; null on totals and when no age has data",
  })
  dn_age!: CohortAge | null;
}

export class DailyRow extends DailyFigures {
  @dateProperty()
  date!: string;
}

export class CohortAgeRevenue {
  @ApiProperty({ enum: COHORT_AGE_VALUES, enumName: "CohortAge", example: "d3" })
  age!: CohortAge;

  @ApiProperty({
    type: "integer",
    minimum: 1,
    example: 11,
    description: "Install days of the range that have reached the age with complete revenue; revenue sums these only",
  })
  install_days!: number;

  @ApiProperty({ type: () => RevenueSplit, description: MONEY_DESCRIPTION })
  revenue!: RevenueSplit;
}

export class DailyReport {
  @dateProperty("2026-11-17")
  from!: string;

  @dateProperty("2026-12-16")
  to!: string;

  @ApiProperty({ type: () => DataFreshness })
  freshness!: DataFreshness;

  @ApiProperty({ type: () => DailyFigures })
  totals!: DailyFigures;

  @ApiProperty({
    type: () => CohortAgeRevenue,
    isArray: true,
    description: "Revenue of the range at each Cohort Age, youngest first; an age no install day has reached is absent",
  })
  cohort_ages!: CohortAgeRevenue[];

  @ApiProperty({
    type: () => DailyRow,
    isArray: true,
    description: "Every day with Delivery in the range, oldest first",
  })
  days!: DailyRow[];
}

export class CountryRow extends CountryFigures {
  @ApiProperty({
    type: String,
    pattern: "^[A-Z]{2}$",
    example: "VN",
    description: "ISO 3166-1 alpha-2; ZZ is unknown",
  })
  country_code!: string;
}

export const PULL_BLOCKS = ["untracked", "credential", "inactive"] as const;

export class DeliveryCoverage {
  @ApiProperty({
    type: "integer",
    minimum: 0,
    maximum: 92,
    description: "Days of the range with Delivery or Cohorts of the Campaign",
  })
  active_days!: number;

  @ApiProperty({
    type: String,
    format: "date",
    isArray: true,
    example: ["2026-12-15"],
    description: "The active days whose by-country Delivery has not been pulled, oldest first",
  })
  missing_days!: string[];

  @ApiProperty({
    enum: PULL_BLOCKS,
    nullable: true,
    type: String,
    description:
      "Why no pull will bring the missing days: the Ad Account is not tracked, its credential is not active, or the " +
      "Ad Platform reports it inactive",
  })
  blocked_by!: (typeof PULL_BLOCKS)[number] | null;
}

export class CountryReport {
  @dateProperty("2026-11-17")
  from!: string;

  @dateProperty("2026-12-16")
  to!: string;

  @ApiProperty({ type: () => DataFreshness })
  freshness!: DataFreshness;

  @ApiProperty({
    type: () => DeliveryCoverage,
    description: "The days Spend, CPM, CTR, CPI and ROAS stand on; Installs and revenue cover the whole range",
  })
  delivery_coverage!: DeliveryCoverage;

  @ApiProperty({
    type: () => CountryFigures,
    description: "Totals over the country tables; may differ slightly from the DailyReport",
  })
  totals!: CountryFigures;

  @ApiProperty({ type: () => CountryRow, isArray: true, description: "Highest Spend first" })
  rows!: CountryRow[];
}
