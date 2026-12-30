import { Body, Controller, HttpStatus, Param, Query, UseInterceptors } from "@nestjs/common";

import { NamingService } from "./naming.service";
import {
  NamingConvention,
  NamingConventionInput,
  NamingConventionList,
  NamingConventionQuery,
  NamingPreview,
  NamingPreviewRequest,
} from "../../../openapi/contract/catalog.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { ClearsAnalyticsReads } from "../../analytics/analytics-read.module";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";
import { RequireStepUp } from "../../iam/step-up/require-step-up";

import type { NamingConventionBody, NamingPreviewBody } from "./naming.service";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { AccessContext } from "../../iam/rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("catalog")
@Controller()
export class NamingConventionsController {
  constructor(private readonly naming: NamingService) {}

  @RequirePermission("connections.view")
  @Endpoint.get("naming-conventions", {
    operationId: "listNamingConventions",
    summary: "Naming Convention versions",
    response: NamingConventionList,
  })
  async list(@Query() query: NamingConventionQuery): Promise<ItemList<NamingConventionBody>> {
    return { items: await this.naming.list(query.ad_account_id) };
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.post("naming-conventions", {
    operationId: "createNamingConvention",
    summary: "Create a new Naming Convention version",
    response: NamingConvention,
  })
  async create(
    @Body() body: NamingConventionInput,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<NamingConventionBody> {
    const created = await this.naming.create(body, access.userId);
    audit({ entityId: created.id, permission: "connections.manage", before: null, after: created });
    return created;
  }

  @RequirePermission("connections.view")
  @Endpoint.post("naming-conventions/:id/preview", {
    operationId: "previewNamingConvention",
    summary: "Parse a sample name with a convention",
    response: NamingPreview,
    status: HttpStatus.OK,
    params: ID_PARAM,
  })
  preview(@Param("id") id: string, @Body() body: NamingPreviewRequest): Promise<NamingPreviewBody> {
    return this.naming.preview(id, body);
  }
}
