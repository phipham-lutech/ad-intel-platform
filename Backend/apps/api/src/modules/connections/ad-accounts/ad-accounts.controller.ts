import { Body, Controller, HttpStatus, Param, Query } from "@nestjs/common";

import { AdAccountService } from "./ad-account.service";
import {
  AdAccount,
  AdAccountListQuery,
  AdAccountBulkTrack,
  AdAccountBulkTrackResult,
  AdAccountPage,
  AdAccountSummary,
  AdAccountUpdate,
} from "../../../openapi/contract/catalog.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { RequirePermission } from "../../iam/rbac/access.decorators";

import type { AdAccountPageView, AdAccountSummaryView, AdAccountView } from "./ad-account.service";

@ContractTag("catalog")
@Controller()
export class AdAccountsController {
  constructor(private readonly accounts: AdAccountService) {}

  @RequirePermission("connections.view")
  @Endpoint.get("ad-accounts", {
    operationId: "listAdAccounts",
    summary: "Ad Accounts discovered by credentials",
    response: AdAccountPage,
  })
  list(@Query() query: AdAccountListQuery): Promise<AdAccountPageView> {
    return this.accounts.list(query);
  }

  @RequirePermission("connections.view")
  @Endpoint.get("ad-accounts/summary", {
    operationId: "getAdAccountSummary",
    summary: "How many Ad Accounts exist, by platform status and tracking state",
    response: AdAccountSummary,
  })
  summary(): Promise<AdAccountSummaryView> {
    return this.accounts.summary();
  }

  @RequirePermission("connections.manage")
  @Endpoint.post("ad-accounts/tracking", {
    operationId: "trackAdAccounts",
    summary: "Track or untrack every Ad Account matching a filter",
    response: AdAccountBulkTrackResult,
    status: HttpStatus.OK,
  })
  trackMany(@Body() body: AdAccountBulkTrack): Promise<{ updated: number }> {
    return this.accounts.setTrackedMany(body);
  }

  @RequirePermission("connections.manage")
  @Endpoint.patch("ad-accounts/:id", {
    operationId: "updateAdAccount",
    summary: "Track or untrack an Ad Account",
    response: AdAccount,
    params: { id: { format: "uuid" } },
  })
  update(@Param("id") id: string, @Body() body: AdAccountUpdate): Promise<AdAccountView> {
    return this.accounts.setTracked(id, body);
  }
}
