import { HttpException, HttpStatus } from "@nestjs/common";

export const AUTH_CODES = {
  validationFailed: "VALIDATION_FAILED",
  invalidCredentials: "INVALID_CREDENTIALS",
  accountLocked: "ACCOUNT_LOCKED",
  unauthenticated: "UNAUTHENTICATED",
  csrfInvalid: "CSRF_INVALID",
  twoFactorRequired: "TWO_FACTOR_REQUIRED",
  currentPasswordInvalid: "CURRENT_PASSWORD_INVALID",
  passwordUnchanged: "PASSWORD_UNCHANGED",
  invalidTotpCode: "INVALID_TOTP_CODE",
  invalidRecoveryCode: "INVALID_RECOVERY_CODE",
  twoFactorAlreadyEnabled: "TWO_FACTOR_ALREADY_ENABLED",
  twoFactorSetupRequired: "TWO_FACTOR_SETUP_REQUIRED",
  twoFactorNotEnabled: "TWO_FACTOR_NOT_ENABLED",
  twoFactorCannotDisable: "TWO_FACTOR_CANNOT_DISABLE",
  twoFactorUnavailable: "TWO_FACTOR_UNAVAILABLE",
  stepUpRequired: "STEP_UP_REQUIRED",
} as const;

export type AuthCode = (typeof AUTH_CODES)[keyof typeof AUTH_CODES];

export class AuthError extends HttpException {
  constructor(code: AuthCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const authErrors = {
  validation: (field: string): AuthError =>
    new AuthError(AUTH_CODES.validationFailed, HttpStatus.BAD_REQUEST, { field }),
  invalidCredentials: (): AuthError => new AuthError(AUTH_CODES.invalidCredentials, HttpStatus.UNAUTHORIZED),
  locked: (lockedUntil: Date): AuthError =>
    new AuthError(AUTH_CODES.accountLocked, HttpStatus.LOCKED, { locked_until: lockedUntil.toISOString() }),
  unauthenticated: (): AuthError => new AuthError(AUTH_CODES.unauthenticated, HttpStatus.UNAUTHORIZED),
  csrf: (): AuthError => new AuthError(AUTH_CODES.csrfInvalid, HttpStatus.FORBIDDEN),
  twoFactorRequired: (): AuthError => new AuthError(AUTH_CODES.twoFactorRequired, HttpStatus.UNAUTHORIZED),
  twoFactorEnrolmentRequired: (): AuthError => new AuthError(AUTH_CODES.twoFactorRequired, HttpStatus.FORBIDDEN),
  invalidStepUpPassword: (): AuthError =>
    new AuthError(AUTH_CODES.invalidCredentials, HttpStatus.BAD_REQUEST, { field: "password" }),
  invalidTotp: (status: HttpStatus, field?: string): AuthError =>
    new AuthError(AUTH_CODES.invalidTotpCode, status, field === undefined ? undefined : { field }),
  invalidRecovery: (): AuthError => new AuthError(AUTH_CODES.invalidRecoveryCode, HttpStatus.UNAUTHORIZED),
  twoFactorAlreadyEnabled: (): AuthError => new AuthError(AUTH_CODES.twoFactorAlreadyEnabled, HttpStatus.CONFLICT),
  twoFactorSetupRequired: (): AuthError => new AuthError(AUTH_CODES.twoFactorSetupRequired, HttpStatus.CONFLICT),
  twoFactorNotEnabled: (): AuthError => new AuthError(AUTH_CODES.twoFactorNotEnabled, HttpStatus.CONFLICT),
  twoFactorCannotDisable: (): AuthError => new AuthError(AUTH_CODES.twoFactorCannotDisable, HttpStatus.FORBIDDEN),
  twoFactorUnavailable: (): AuthError => new AuthError(AUTH_CODES.twoFactorUnavailable, HttpStatus.SERVICE_UNAVAILABLE),
  stepUpRequired: (): AuthError => new AuthError(AUTH_CODES.stepUpRequired, HttpStatus.UNAUTHORIZED),
  currentPasswordInvalid: (): AuthError =>
    new AuthError(AUTH_CODES.currentPasswordInvalid, HttpStatus.BAD_REQUEST, { field: "current_password" }),
  passwordUnchanged: (): AuthError =>
    new AuthError(AUTH_CODES.passwordUnchanged, HttpStatus.BAD_REQUEST, { field: "new_password" }),
};
