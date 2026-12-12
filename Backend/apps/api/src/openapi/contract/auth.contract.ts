import { Body, Controller, HttpStatus } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import { dateTimeProperty, UUID_EXAMPLE, uuidProperty } from "./common.dto";
import { ContractTag, Endpoint, notImplemented } from "./endpoint";

export class AppScope {
  @ApiProperty({ type: Boolean, example: false, description: "True when the user sees every App" })
  all!: boolean;

  @ApiProperty({ type: String, format: "uuid", isArray: true, example: [UUID_EXAMPLE] })
  app_ids!: string[];
}

export class CurrentUser {
  @uuidProperty()
  id!: string;

  @ApiProperty({ type: String, format: "email", example: "analyst@lutech.vn" })
  email!: string;

  @ApiProperty({ type: String, example: "Minh Anh" })
  display_name!: string;

  @ApiProperty({ type: String, isArray: true, example: ["analyst"] })
  roles!: string[];

  @ApiProperty({ type: String, isArray: true, example: ["overview.view", "campaigns.view", "creatives.view"] })
  permissions!: string[];

  @ApiProperty({ type: () => AppScope })
  app_scope!: AppScope;

  @ApiProperty({ type: Boolean, example: false })
  two_factor_enabled!: boolean;

  @ApiProperty({ type: Boolean, example: false, description: "Role or system flag forces 2FA for this user" })
  two_factor_required!: boolean;

  @dateTimeProperty(undefined, true)
  step_up_expires_at!: string | null;
}

export class Session {
  @ApiProperty({ type: () => CurrentUser })
  user!: CurrentUser;

  @ApiProperty({
    type: String,
    example: "c2f1d9b7e4a84c0f9b3a",
    description: "Send back in the X-CSRF-Token header on every non-GET request",
  })
  csrf_token!: string;
}

export class LoginRequest {
  @ApiProperty({ type: String, format: "email", example: "analyst@lutech.vn" })
  email!: string;

  @ApiProperty({ type: String, format: "password", minLength: 1, example: "correct horse battery staple" })
  password!: string;

  @ApiPropertyOptional({ type: String, pattern: "^\\d{6}$", example: "123456" })
  totp_code?: string;

  @ApiPropertyOptional({ type: String, example: "k3c9-2mfa-x81q" })
  recovery_code?: string;
}

export class TwoFactorSetup {
  @ApiProperty({ type: String, example: "JBSWY3DPEHPK3PXP" })
  secret!: string;

  @ApiProperty({ type: String, example: "otpauth://totp/AdIntel:analyst%40lutech.vn?secret=JBSWY3DPEHPK3PXP" })
  otpauth_url!: string;
}

export class TotpCodeRequest {
  @ApiProperty({ type: String, pattern: "^\\d{6}$", example: "123456" })
  code!: string;
}

export class RecoveryCodes {
  @ApiProperty({ type: String, isArray: true, example: ["k3c9-2mfa-x81q", "p0dz-77ab-m2kc"] })
  recovery_codes!: string[];
}

export class StepUpRequest {
  @ApiPropertyOptional({ type: String, format: "password", example: "correct horse battery staple" })
  password?: string;

  @ApiPropertyOptional({ type: String, pattern: "^\\d{6}$", example: "123456" })
  totp_code?: string;
}

export class StepUpGrant {
  @dateTimeProperty("2026-12-13T09:25:00+07:00")
  expires_at!: string;
}

export class ChangePasswordRequest {
  @ApiProperty({ type: String, format: "password", example: "old password" })
  current_password!: string;

  @ApiProperty({ type: String, format: "password", minLength: 12, example: "a much longer new password" })
  new_password!: string;
}

@ContractTag("auth")
@Controller("auth")
export class AuthContractController {
  @Endpoint.post("login", {
    operationId: "login",
    summary: "Log in with email and password",
    response: Session,
    status: HttpStatus.OK,
    public: true,
  })
  login(@Body() body: LoginRequest): Session {
    return notImplemented({ body });
  }

  @Endpoint.post("logout", { operationId: "logout", summary: "End the current session" })
  logout(): void {
    notImplemented();
  }

  @Endpoint.get("me", { operationId: "getMe", summary: "Current user and CSRF token", response: Session })
  me(): Session {
    return notImplemented();
  }

  @Endpoint.post("2fa/setup", {
    operationId: "setupTwoFactor",
    summary: "Start TOTP enrolment",
    response: TwoFactorSetup,
    status: HttpStatus.OK,
  })
  setupTwoFactor(): TwoFactorSetup {
    return notImplemented();
  }

  @Endpoint.post("2fa/verify", {
    operationId: "verifyTwoFactor",
    summary: "Confirm TOTP enrolment and receive recovery codes",
    response: RecoveryCodes,
    status: HttpStatus.OK,
  })
  verifyTwoFactor(@Body() body: TotpCodeRequest): RecoveryCodes {
    return notImplemented({ body });
  }

  @Endpoint.post("2fa/disable", { operationId: "disableTwoFactor", summary: "Disable TOTP" })
  disableTwoFactor(@Body() body: TotpCodeRequest): void {
    notImplemented({ body });
  }

  @Endpoint.post("step-up", {
    operationId: "stepUp",
    summary: "Re-authenticate for sensitive actions (10 minutes)",
    response: StepUpGrant,
    status: HttpStatus.OK,
  })
  stepUp(@Body() body: StepUpRequest): StepUpGrant {
    return notImplemented({ body });
  }

  @Endpoint.post("password", { operationId: "changePassword", summary: "Change own password" })
  changePassword(@Body() body: ChangePasswordRequest): void {
    notImplemented({ body });
  }
}
