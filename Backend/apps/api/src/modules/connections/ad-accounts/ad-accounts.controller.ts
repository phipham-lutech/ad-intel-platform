import { Body, Controller, Param, Query } from "@nestjs/common";

import { AdAccountService } from "./ad-account.service";
import {
  AdAccount,
  AdAccountListQuery,
  AdAccountPage,
  AdAccountUpdate,
} from "../../../openapi/contract/catalog.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { RequirePermission } from "../../iam/rbac/access.decorators";

import type { AdAccountView } from "./ad-account.service";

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
  list(@Query() query: AdAccountListQuery): Promise<{ items: AdAccountView[]; next_cursor: string | null }> {
    return this.accounts.list(query);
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
