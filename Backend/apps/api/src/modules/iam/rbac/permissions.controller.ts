import { PERMISSIONS } from "@adintel/shared";
import { Controller } from "@nestjs/common";

import { RequirePermission } from "./access.decorators";
import { PermissionList } from "../../../openapi/contract/access.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";

@ContractTag("access")
@Controller()
export class PermissionsController {
  @RequirePermission("users.view", "roles.view")
  @Endpoint.get("permissions", {
    operationId: "listPermissions",
    summary: "Permission catalog declared in code",
    response: PermissionList,
  })
  listPermissions(): { items: typeof PERMISSIONS } {
    return { items: PERMISSIONS };
  }
}
