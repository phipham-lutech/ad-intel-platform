import { Controller, Param, Query } from "@nestjs/common";

import { KeyUsageService } from "./key-usage.service";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { KeyRequestDays, KeyRequestDaysQuery, KeyUsageList } from "../../../openapi/contract/key-usage.contract";
import { RequirePermission } from "../../iam/rbac/access.decorators";

import type { KeyRequestDaysView, KeyUsageView } from "./key-usage.service";

@ContractTag("data-health")
@Controller("data-health/keys")
export class KeyUsageController {
  constructor(private readonly keys: KeyUsageService) {}

  @RequirePermission("data_health.view")
  @Endpoint.get("", {
    operationId: "listKeyUsage",
    summary: "Status and recent request counts of every platform and AI key",
    response: KeyUsageList,
  })
  list(): Promise<{ items: KeyUsageView[] }> {
    return this.keys.list();
  }

  @RequirePermission("data_health.view")
  @Endpoint.get(":id/requests", {
    operationId: "getKeyRequestDays",
    summary: "Requests sent with one key, per day",
    response: KeyRequestDays,
    params: { id: { format: "uuid" as const } },
  })
  requestDays(@Param("id") id: string, @Query() query: KeyRequestDaysQuery): Promise<KeyRequestDaysView> {
    return this.keys.requestDays(id, query);
  }
}
