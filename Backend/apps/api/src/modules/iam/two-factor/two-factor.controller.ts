import { Body, Controller, HttpStatus, UseGuards } from "@nestjs/common";

import { AllowPendingTwoFactor } from "./allow-pending-two-factor";
import { TwoFactorService } from "./two-factor.service";
import { RecoveryCodes, TotpCodeRequest, TwoFactorSetup } from "../../../openapi/contract/auth.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { CurrentAuth, SessionGuard } from "../auth/auth.guard";
import { Authenticated } from "../rbac/access.decorators";

import type { RecoveryCodesBody, TwoFactorSetupBody } from "./two-factor.service";
import type { AuthContext } from "../auth/http";

@ContractTag("auth")
@Controller("auth")
@UseGuards(SessionGuard)
@Authenticated()
@AllowPendingTwoFactor()
export class TwoFactorController {
  constructor(private readonly twoFactor: TwoFactorService) {}

  @Endpoint.post("2fa/setup", {
    operationId: "setupTwoFactor",
    summary: "Start TOTP enrolment",
    response: TwoFactorSetup,
    status: HttpStatus.OK,
  })
  setup(@CurrentAuth() auth: AuthContext): Promise<TwoFactorSetupBody> {
    return this.twoFactor.setup(auth);
  }

  @Endpoint.post("2fa/verify", {
    operationId: "verifyTwoFactor",
    summary: "Confirm TOTP enrolment and receive recovery codes",
    response: RecoveryCodes,
    status: HttpStatus.OK,
  })
  verify(@CurrentAuth() auth: AuthContext, @Body() body: TotpCodeRequest): Promise<RecoveryCodesBody> {
    return this.twoFactor.verify(auth, body);
  }

  @Endpoint.post("2fa/disable", { operationId: "disableTwoFactor", summary: "Disable TOTP" })
  disable(@CurrentAuth() auth: AuthContext, @Body() body: TotpCodeRequest): Promise<void> {
    return this.twoFactor.disable(auth, body);
  }
}
