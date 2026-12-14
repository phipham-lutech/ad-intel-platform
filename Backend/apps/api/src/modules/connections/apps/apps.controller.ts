import { Body, Controller, Param, Query } from "@nestjs/common";

import { AppService } from "./app.service";
import { App, AppInput, AppPage } from "../../../openapi/contract/catalog.contract";
import { CursorQuery } from "../../../openapi/contract/common.dto";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Authenticated, RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { AppView } from "./app.service";
import type { AccessContext } from "../../iam/rbac/access-context";

@ContractTag("catalog")
@Controller()
export class AppsController {
  constructor(private readonly apps: AppService) {}

  @Authenticated()
  @Endpoint.get("apps", { operationId: "listApps", summary: "Apps in the user's App Scope", response: AppPage })
  list(
    @Query() query: CursorQuery,
    @CurrentAccess() access: AccessContext,
  ): Promise<{ items: AppView[]; next_cursor: string | null }> {
    return this.apps.list(query, access.appScope);
  }

  @RequirePermission("connections.manage")
  @Endpoint.post("apps", { operationId: "createApp", summary: "Register an App", response: App })
  create(@Body() body: AppInput): Promise<AppView> {
    return this.apps.create(body);
  }

  @RequirePermission("connections.manage")
  @Endpoint.put("apps/:id", {
    operationId: "updateApp",
    summary: "Update an App",
    response: App,
    params: { id: { format: "uuid" } },
  })
  update(@Param("id") id: string, @Body() body: AppInput, @CurrentAccess() access: AccessContext): Promise<AppView> {
    return this.apps.update(id, body, access.appScope);
  }
}
