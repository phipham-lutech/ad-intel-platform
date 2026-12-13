import { Controller, Get } from "@nestjs/common";

import { Public } from "./modules/iam/rbac/access.decorators";

@Controller()
export class HealthController {
  @Public()
  @Get("healthz")
  healthz(): { status: "ok" } {
    return { status: "ok" };
  }
}
