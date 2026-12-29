import { ROLE_LEVELS } from "@adintel/shared";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import { dateTimeProperty, UUID_EXAMPLE, uuidProperty } from "./common.dto";

import type { RoleLevel } from "@adintel/shared";

export function roleLevelProperty(): PropertyDecorator {
  return ApiProperty({
    enum: ROLE_LEVELS,
    enumName: "RoleLevel",
    example: "member",
    description:
      "Whom holders manage. system: everybody, with every Permission and App. branch: everybody but system. " +
      "leader: members of the Teams they lead. member: nobody.",
  });
}

const avatarProperty = (): PropertyDecorator =>
  ApiProperty({
    type: String,
    nullable: true,
    example: "animal-fox",
    description: "Id of a preset avatar, <theme>-<name>; null shows the initials",
  });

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

  @avatarProperty()
  avatar!: string | null;

  @ApiProperty({ type: String, isArray: true, example: ["analyst"] })
  roles!: string[];

  @roleLevelProperty()
  role_level!: RoleLevel;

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

  @ApiProperty({ type: String, example: "otpauth://totp/Ads%20Analytics:analyst%40lutech.vn?secret=JBSWY3DPEHPK3PXP" })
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

export class SetAvatarRequest {
  @avatarProperty()
  avatar!: string | null;
}
