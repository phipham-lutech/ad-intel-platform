import { Body, Controller, Param, Query, UseInterceptors } from "@nestjs/common";

import { AppService } from "./app.service";
import { RevenueSettingsService } from "./revenue-settings.service";
import {
  App,
  AppInput,
  AppPage,
  RevenueSettings,
  RevenueSettingsInput,
} from "../../../openapi/contract/catalog.contract";
import { CursorQuery } from "../../../openapi/contract/common.dto";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { ClearsAnalyticsReads } from "../../analytics/analytics-read.module";
import { Authenticated, RequirePermission } from "../../iam/rbac/access.decorators";
import { CurrentAccess } from "../../iam/rbac/current-access";

import type { AppView } from "./app.service";
import type { RevenueSettingsView } from "./revenue-settings.service";
import type { AccessContext } from "../../iam/rbac/access-context";

@ContractTag("catalog")
@Controller()
export class AppsController {
  constructor(
    private readonly apps: AppService,
    private readonly revenue: RevenueSettingsService,
  ) {}

  @Authenticated()
  @Endpoint.get("apps", { operationId: "listApps", summary: "Apps in the user's App Scope", response: AppPage })
  list(
    @Query() query: CursorQuery,
    @CurrentAccess() access: AccessContext,
  ): Promise<{ items: AppView[]; next_cursor: string | null }> {
    return this.apps.list(query, access.appScope);
  }

  @RequirePermission("connections.manage")
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.post("apps", { operationId: "createApp", summary: "Register an App", response: App })
  create(@Body() body: AppInput): Promise<AppView> {
    return this.apps.create(body);
  }

  @RequirePermission("connections.manage")
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.put("apps/:id", {
    operationId: "updateApp",
    summary: "Update an App",
    response: App,
    params: { id: { format: "uuid" } },
  })
  update(@Param("id") id: string, @Body() body: AppInput, @CurrentAccess() access: AccessContext): Promise<AppView> {
    return this.apps.update(id, body, access.appScope);
  }

  @Authenticated()
  @Endpoint.get("apps/:id/revenue-settings", {
    operationId: "getAppRevenueSettings",
    summary: "How the App's IAP and Subscription Revenue becomes counted money",
    response: RevenueSettings,
    params: { id: { format: "uuid" } },
  })
  revenueSettings(@Param("id") id: string, @CurrentAccess() access: AccessContext): Promise<RevenueSettingsView> {
    return this.revenue.get(id, access.appScope);
  }

  @RequirePermission("connections.manage")
  @UseInterceptors(ClearsAnalyticsReads)
  @Endpoint.put("apps/:id/revenue-settings", {
    operationId: "replaceAppRevenueSettings",
    summary: "Replace the App's revenue settings and store fee schedule",
    response: RevenueSettings,
    params: { id: { format: "uuid" } },
  })
  replaceRevenueSettings(
    @Param("id") id: string,
    @Body() body: RevenueSettingsInput,
    @CurrentAccess() access: AccessContext,
  ): Promise<RevenueSettingsView> {
    return this.revenue.replace(id, body, access.appScope);
  }
}
