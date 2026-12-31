import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import {
  CursorQuery,
  cursorPage,
  dateProperty,
  dateTimeProperty,
  DECIMAL_PATTERN,
  decimalProperty,
  itemList,
  OS_VALUES,
  platformProperty,
  UUID_EXAMPLE,
  uuidProperty,
} from "./common.dto";

import type { Os } from "./common.dto";

const GAP_STATUS_VALUES = ["pending", "gap_retrying"] as const;
const PULL_BLOCK_VALUES = ["credential_error", "credential_disabled", "credential_missing"] as const;
const HOLD_STATUS_VALUES = ["open", "released"] as const;
const ALERT_KIND_VALUES = [
  "gap",
  "anomaly",
  "orphan_campaign",
  "untracked_account",
  "unmapped_campaign",
  "enrichment_down",
  "fx_provisional",
  "app_mapping_conflict",
  "credential_error",
  "ai_key_error",
] as const;
const ALERT_STATUS_VALUES = ["open", "resolved"] as const;
const FORMULA_STATUS_VALUES = ["draft", "active", "retired"] as const;

export class Gap {
  @platformProperty()
  platform!: string;

  @uuidProperty()
  ad_account_id!: string;

  @ApiProperty({ type: String, example: "LT Games VN 01" })
  ad_account_name!: string;

  @dateProperty()
  reporting_date!: string;

  @ApiProperty({ type: Number, minimum: 0, maximum: 23, example: 13 })
  reporting_hour!: number;

  @ApiProperty({ type: String, example: "delivery" })
  kind!: string;

  @ApiProperty({ enum: GAP_STATUS_VALUES, enumName: "GapStatus", example: "gap_retrying" })
  status!: (typeof GAP_STATUS_VALUES)[number];

  @dateTimeProperty(undefined, true)
  last_synced_at!: string | null;
}

export class ReconciliationSummary {
  // The newest clean run; a failed run never moves it.
  @dateTimeProperty(undefined, true)
  last_run_at!: string | null;

  @dateTimeProperty(undefined, true)
  last_failed_at!: string | null;

  // The error of the newest failed run while no clean run came after it, else null.
  @ApiProperty({ type: String, nullable: true, maxLength: 500, example: null })
  last_error!: string | null;

  @ApiProperty({ type: Number, minimum: 0, example: 3 })
  suspect_hours!: number;
}

export class ReconcileRequest {
  @ApiPropertyOptional({ type: String, format: "uuid", example: UUID_EXAMPLE })
  adAccountId?: string;

  // window: today and yesterday first, then T-2..T-7. today: today only.
  @ApiPropertyOptional({ enum: ["window", "today"], default: "window", example: "today" })
  scope?: "window" | "today";
}

export class ReconcileQueued {
  @ApiProperty({ enum: ["queued"] })
  status!: "queued";
}

export class HourSyncItem {
  @uuidProperty()
  ad_account_id!: string;

  // Today or one of the seven days before it.
  @dateProperty()
  reporting_date!: string;

  @ApiProperty({
    type: "array",
    items: { type: "integer", minimum: 0, maximum: 23 },
    minItems: 1,
    maxItems: 24,
    uniqueItems: true,
    example: [13, 14],
  })
  hours!: number[];
}

export class HourSyncRequest {
  @ApiProperty({ type: () => HourSyncItem, isArray: true, minItems: 1, maxItems: 500 })
  items!: HourSyncItem[];
}

export class HourSyncQueued {
  @ApiProperty({ enum: ["queued"] })
  status!: "queued";
}

export const GapPage = cursorPage(Gap, "GapPage");

export class Freshness {
  @platformProperty()
  platform!: string;

  @uuidProperty()
  ad_account_id!: string;

  @ApiProperty({ type: String, example: "LT Games VN 01" })
  ad_account_name!: string;

  @ApiProperty({ type: String, format: "date", nullable: true, example: "2026-12-18" })
  latest_ok_date!: string | null;

  @ApiProperty({ type: Number, nullable: true, minimum: 0, maximum: 23, example: 23 })
  latest_ok_hour!: number | null;

  @dateTimeProperty(undefined, true)
  last_synced_at!: string | null;

  @dateTimeProperty(undefined, true)
  rate_limited_until!: string | null;

  @ApiProperty({ enum: PULL_BLOCK_VALUES, enumName: "PullBlock", nullable: true, example: "credential_error" })
  pull_blocked_by!: (typeof PULL_BLOCK_VALUES)[number] | null;
}

export const FreshnessPage = cursorPage(Freshness, "FreshnessPage");

export class DataHealthQuery extends CursorQuery {
  @ApiPropertyOptional({ type: String, example: "meta" })
  platform?: string;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  ad_account_id?: string;
}

export class AnomalyHold {
  @uuidProperty()
  id!: string;

  @platformProperty()
  platform!: string;

  @uuidProperty()
  ad_account_id!: string;

  @dateProperty()
  reporting_date!: string;

  @ApiProperty({ type: Number, minimum: 0, maximum: 23, example: 9 })
  reporting_hour!: number;

  @ApiProperty({ type: String, example: "SPEND_SPIKE" })
  rule!: string;

  @decimalProperty("5120.0000")
  observed!: string;

  @decimalProperty("640.0000")
  baseline!: string;

  @ApiProperty({ enum: HOLD_STATUS_VALUES, enumName: "AnomalyHoldStatus", example: "open" })
  status!: (typeof HOLD_STATUS_VALUES)[number];

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: null })
  resolved_by!: string | null;

  @dateTimeProperty()
  created_at!: string;
}

export const AnomalyHoldPage = cursorPage(AnomalyHold, "AnomalyHoldPage");

export class AnomalyHoldQuery extends DataHealthQuery {
  @ApiPropertyOptional({ enum: HOLD_STATUS_VALUES, enumName: "AnomalyHoldStatus", default: "open" })
  status?: (typeof HOLD_STATUS_VALUES)[number];
}

export class DataHealthAlert {
  @uuidProperty()
  id!: string;

  @ApiProperty({ enum: ALERT_KIND_VALUES, enumName: "DataHealthAlertKind", example: "unmapped_campaign" })
  kind!: (typeof ALERT_KIND_VALUES)[number];

  @ApiProperty({ type: "object", additionalProperties: true, example: { campaign_id: UUID_EXAMPLE } })
  ref!: Record<string, unknown>;

  @ApiProperty({ enum: ALERT_STATUS_VALUES, enumName: "DataHealthAlertStatus", example: "open" })
  status!: (typeof ALERT_STATUS_VALUES)[number];

  @dateTimeProperty()
  created_at!: string;
}

export const DataHealthAlertPage = cursorPage(DataHealthAlert, "DataHealthAlertPage");

export class DataHealthAlertQuery extends CursorQuery {
  @ApiPropertyOptional({ enum: ALERT_KIND_VALUES, enumName: "DataHealthAlertKind" })
  kind?: (typeof ALERT_KIND_VALUES)[number];

  @ApiPropertyOptional({ enum: ALERT_STATUS_VALUES, enumName: "DataHealthAlertStatus", default: "open" })
  status?: (typeof ALERT_STATUS_VALUES)[number];
}

export class DataHealthSummaryCounts {
  @ApiProperty({ type: Number, minimum: 0, example: 20 })
  gap!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 0 })
  anomaly!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 1419 })
  orphan_campaign!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 0 })
  untracked_account!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 581 })
  unmapped_campaign!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 0 })
  enrichment_down!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 0 })
  fx_provisional!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 0 })
  app_mapping_conflict!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 0 })
  credential_error!: number;

  @ApiProperty({ type: Number, minimum: 0, example: 0 })
  ai_key_error!: number;
}

export class DataHealthSummary {
  @ApiProperty({ type: DataHealthSummaryCounts })
  counts!: DataHealthSummaryCounts;
}

export class DataHealthSummaryQuery {
  @ApiPropertyOptional({ type: String, example: "meta" })
  platform?: string;
}

export class FormulaThresholds {
  @ApiProperty({ type: Number, example: 7 })
  winner_min_days_android!: number;

  @ApiProperty({ type: Number, example: 10 })
  winner_min_days_ios!: number;

  @decimalProperty("2500")
  winner_min_spend_usd!: string;

  @ApiProperty({ type: Number, example: 400 })
  winner_min_installs!: number;

  @decimalProperty("90")
  min_coverage!: string;

  @decimalProperty("82")
  min_data_trust!: string;

  @decimalProperty("68")
  min_good_time_ratio!: string;

  @decimalProperty("70")
  good_score!: string;
}

export class FormulaWeights {
  @decimalProperty("0.35")
  rev!: string;

  @decimalProperty("0.20")
  acq!: string;

  @decimalProperty("0.15")
  conv!: string;

  @decimalProperty("0.10")
  ret!: string;

  @decimalProperty("0.10")
  stab!: string;

  @decimalProperty("0.10")
  trust!: string;
}

export class FormulaVersion {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: UUID_EXAMPLE })
  app_id!: string | null;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", nullable: true, example: "android" })
  os!: Os | null;

  @ApiProperty({ type: () => FormulaWeights })
  weights!: FormulaWeights;

  @ApiProperty({ type: () => FormulaThresholds })
  thresholds!: FormulaThresholds;

  @ApiProperty({ enum: FORMULA_STATUS_VALUES, enumName: "FormulaVersionStatus", example: "active" })
  status!: (typeof FORMULA_STATUS_VALUES)[number];

  @ApiProperty({ type: String, format: "uuid", nullable: true, example: UUID_EXAMPLE })
  created_by!: string | null;

  @dateTimeProperty(undefined, true)
  activated_at!: string | null;
}

export const FormulaVersionList = itemList(FormulaVersion, "FormulaVersionList");

export class FormulaVersionInput {
  @ApiProperty({ type: String, format: "uuid", nullable: true, example: UUID_EXAMPLE })
  app_id!: string | null;

  @ApiProperty({ enum: OS_VALUES, enumName: "Os", nullable: true, example: "android" })
  os!: Os | null;

  @ApiProperty({ type: () => FormulaWeights })
  weights!: FormulaWeights;

  @ApiProperty({ type: () => FormulaThresholds })
  thresholds!: FormulaThresholds;
}

export class FxRate {
  @dateProperty()
  rate_date!: string;

  @ApiProperty({ type: String, pattern: "^[A-Z]{3}$", example: "USD" })
  source_currency!: string;

  @ApiProperty({ type: String, pattern: "^[A-Z]{3}$", example: "VND" })
  target_currency!: string;

  @decimalProperty("25420.0000")
  rate!: string;

  @ApiProperty({ type: String, example: "vietcombank" })
  provider!: string;

  @ApiProperty({ type: Boolean, example: false })
  is_override!: boolean;

  @ApiProperty({ type: Boolean, example: false })
  provisional!: boolean;

  @dateTimeProperty()
  fetched_at!: string;
}

export const FxRateList = itemList(FxRate, "FxRateList");

export class FxRateQuery {
  @ApiProperty({ type: String, format: "date", example: "2026-11-13" })
  from!: string;

  @ApiProperty({ type: String, format: "date", example: "2026-12-12" })
  to!: string;

  @ApiPropertyOptional({ type: String, example: "USD" })
  source_currency?: string;
}

export class FxRateOverride {
  @ApiProperty({ type: String, pattern: "^[A-Z]{3}$", example: "USD" })
  source_currency!: string;

  @ApiProperty({ type: String, pattern: "^[A-Z]{3}$", example: "VND" })
  target_currency!: string;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, example: "25420.0000" })
  rate!: string;
}
