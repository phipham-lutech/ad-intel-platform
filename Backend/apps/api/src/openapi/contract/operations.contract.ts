import { Body, Controller, HttpStatus, Param, Query } from "@nestjs/common";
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
import { ContractTag, Endpoint, notImplemented } from "./endpoint";
import { RequirePermission } from "../../modules/iam/rbac/access.decorators";

import type { CursorPage, ItemList, Os } from "./common.dto";

const GAP_STATUS_VALUES = ["pending", "gap_retrying"] as const;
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
] as const;
const ALERT_STATUS_VALUES = ["open", "resolved"] as const;
const FORMULA_STATUS_VALUES = ["draft", "active", "retired"] as const;
const ID_PARAM = { id: { format: "uuid" as const } };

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

export const GapPage = cursorPage(Gap, "GapPage");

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

  @uuidProperty()
  created_by!: string;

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

@ContractTag("data-health")
@Controller("data-health")
export class DataHealthContractController {
  @RequirePermission("data_health.view")
  @Endpoint.get("gaps", { operationId: "listGaps", summary: "Missing or retrying hours", response: GapPage })
  listGaps(@Query() query: DataHealthQuery): CursorPage<Gap> {
    return notImplemented({ query });
  }

  @RequirePermission("data_health.view")
  @Endpoint.get("anomaly-holds", {
    operationId: "listAnomalyHolds",
    summary: "Anomaly Holds",
    response: AnomalyHoldPage,
  })
  listAnomalyHolds(@Query() query: AnomalyHoldQuery): CursorPage<AnomalyHold> {
    return notImplemented({ query });
  }

  @RequirePermission("data_health.release_hold")
  @Endpoint.post("anomaly-holds/:id/release", {
    operationId: "releaseAnomalyHold",
    summary: "Release an Anomaly Hold",
    response: AnomalyHold,
    status: HttpStatus.OK,
    params: ID_PARAM,
  })
  releaseAnomalyHold(@Param("id") id: string): AnomalyHold {
    return notImplemented({ id });
  }

  @RequirePermission("data_health.view")
  @Endpoint.get("alerts", { operationId: "listDataHealthAlerts", summary: "Alerts", response: DataHealthAlertPage })
  listAlerts(@Query() query: DataHealthAlertQuery): CursorPage<DataHealthAlert> {
    return notImplemented({ query });
  }
}

@ContractTag("formulas")
@Controller()
export class FormulaFxContractController {
  @RequirePermission("formulas.view")
  @Endpoint.get("formula-versions", {
    operationId: "listFormulaVersions",
    summary: "Formula Versions",
    response: FormulaVersionList,
  })
  listFormulaVersions(): ItemList<FormulaVersion> {
    return notImplemented();
  }

  @RequirePermission("formulas.manage")
  @Endpoint.post("formula-versions", {
    operationId: "createFormulaVersion",
    summary: "Create a draft Formula Version",
    response: FormulaVersion,
  })
  createFormulaVersion(@Body() body: FormulaVersionInput): FormulaVersion {
    return notImplemented({ body });
  }

  @RequirePermission("formulas.manage")
  @Endpoint.post("formula-versions/:id/activate", {
    operationId: "activateFormulaVersion",
    summary: "Activate a draft Formula Version (step-up)",
    response: FormulaVersion,
    status: HttpStatus.OK,
    params: ID_PARAM,
  })
  activateFormulaVersion(@Param("id") id: string): FormulaVersion {
    return notImplemented({ id });
  }

  @RequirePermission("fx.view")
  @Endpoint.get("fx-rates", { operationId: "listFxRates", summary: "FX Rates per day", response: FxRateList })
  listFxRates(@Query() query: FxRateQuery): ItemList<FxRate> {
    return notImplemented({ query });
  }

  @RequirePermission("fx.override")
  @Endpoint.put("fx-rates/:date", {
    operationId: "overrideFxRate",
    summary: "Override the FX Rate of a day (step-up)",
    response: FxRate,
    params: { date: { format: "date" } },
  })
  overrideFxRate(@Param("date") date: string, @Body() body: FxRateOverride): FxRate {
    return notImplemented({ date, body });
  }
}
