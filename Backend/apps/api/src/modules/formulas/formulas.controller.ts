import { Body, Controller, HttpStatus, Param } from "@nestjs/common";

import { FormulaService } from "./formulas.service";
import { ContractTag, Endpoint } from "../../openapi/contract/endpoint";
import { FormulaVersion, FormulaVersionInput, FormulaVersionList } from "../../openapi/contract/operations.contract";
import { Audit } from "../iam/audit/audit.context";
import { RequirePermission } from "../iam/rbac/access.decorators";
import { CurrentAccess } from "../iam/rbac/current-access";
import { RequireStepUp } from "../iam/step-up/require-step-up";

import type { FormulaView } from "./formulas.service";
import type { AuditRecorder } from "../iam/audit/audit.context";
import type { AccessContext } from "../iam/rbac/access-context";

@ContractTag("formulas")
@Controller()
export class FormulasController {
  constructor(private readonly formulas: FormulaService) {}

  @RequirePermission("formulas.view")
  @Endpoint.get("formula-versions", {
    operationId: "listFormulaVersions",
    summary: "Formula Versions",
    response: FormulaVersionList,
  })
  list(@CurrentAccess() access: AccessContext): Promise<{ items: FormulaView[] }> {
    return this.formulas.list(access.appScope);
  }

  @RequirePermission("formulas.manage")
  @Endpoint.post("formula-versions", {
    operationId: "createFormulaVersion",
    summary: "Create a draft Formula Version",
    response: FormulaVersion,
  })
  create(
    @Body() body: FormulaVersionInput,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<FormulaView> {
    return this.formulas.createDraft(body, access.userId, access.appScope, audit);
  }

  @RequirePermission("formulas.manage")
  @RequireStepUp()
  @Endpoint.post("formula-versions/:id/activate", {
    operationId: "activateFormulaVersion",
    summary: "Activate a draft Formula Version (step-up)",
    response: FormulaVersion,
    status: HttpStatus.OK,
    params: { id: { format: "uuid" } },
  })
  activate(
    @Param("id") id: string,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<FormulaView> {
    return this.formulas.activate(id, access.appScope, audit);
  }
}
