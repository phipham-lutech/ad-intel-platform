import { Body, Controller, Param, Query } from "@nestjs/common";

import { FxService } from "./fx.service";
import { ContractTag, Endpoint } from "../../openapi/contract/endpoint";
import { FxRate, FxRateList, FxRateOverride, FxRateQuery } from "../../openapi/contract/operations.contract";
import { Audit } from "../iam/audit/audit.context";
import { RequirePermission } from "../iam/rbac/access.decorators";
import { RequireStepUp } from "../iam/step-up/require-step-up";

import type { FxRateView } from "./fx.service";
import type { AuditRecorder } from "../iam/audit/audit.context";

@ContractTag("formulas")
@Controller()
export class FxController {
  constructor(private readonly fx: FxService) {}

  @RequirePermission("fx.view")
  @Endpoint.get("fx-rates", { operationId: "listFxRates", summary: "FX Rates per day", response: FxRateList })
  list(@Query() query: FxRateQuery): Promise<{ items: FxRateView[] }> {
    return this.fx.list(query);
  }

  @RequirePermission("fx.override")
  @RequireStepUp()
  @Endpoint.put("fx-rates/:date", {
    operationId: "overrideFxRate",
    summary: "Override the FX Rate of a day (step-up)",
    response: FxRate,
    params: { date: { format: "date" } },
  })
  override(
    @Param("date") date: string,
    @Body() body: FxRateOverride,
    @Audit() audit: AuditRecorder,
  ): Promise<FxRateView> {
    return this.fx.override(date, body, audit);
  }
}
