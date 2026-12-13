import { Body, Controller, HttpStatus, UseGuards } from "@nestjs/common";

import { StepUpService } from "./step-up.service";
import { StepUpGrant, StepUpRequest } from "../../../openapi/contract/auth.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { CurrentAuth, SessionGuard } from "../auth/auth.guard";
import { Authenticated } from "../rbac/access.decorators";

import type { StepUpGrantBody } from "./step-up.service";
import type { AuthContext } from "../auth/http";

@ContractTag("auth")
@Controller("auth")
export class StepUpController {
  constructor(private readonly stepUp: StepUpService) {}

  @UseGuards(SessionGuard)
  @Authenticated()
  @Endpoint.post("step-up", {
    operationId: "stepUp",
    summary: "Re-authenticate for sensitive actions (10 minutes)",
    response: StepUpGrant,
    status: HttpStatus.OK,
  })
  grant(@CurrentAuth() auth: AuthContext, @Body() body: StepUpRequest): Promise<StepUpGrantBody> {
    return this.stepUp.stepUp(auth, body);
  }
}
