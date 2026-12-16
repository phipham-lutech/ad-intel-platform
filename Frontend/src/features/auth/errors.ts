import { ApiError } from "../../api/client";

import type { TFunction } from "i18next";

const isApiError = (error: unknown): error is ApiError => error instanceof ApiError;

export const STEP_UP_REQUIRED = "STEP_UP_REQUIRED";
export const TWO_FACTOR_REQUIRED = "TWO_FACTOR_REQUIRED";

const KNOWN_CODES = new Set([
  "INVALID_CREDENTIALS",
  "ACCOUNT_LOCKED",
  "TWO_FACTOR_REQUIRED",
  "INVALID_TOTP_CODE",
  "INVALID_RECOVERY_CODE",
  STEP_UP_REQUIRED,
  "VALIDATION_FAILED",
  "CURRENT_PASSWORD_INVALID",
  "PASSWORD_UNCHANGED",
]);

export const errorMessageKey = (error: unknown): string => {
  if (!isApiError(error)) return "errors.NETWORK";
  return KNOWN_CODES.has(error.code) ? `errors.${error.code}` : "errors.UNKNOWN_ERROR";
};

export const translateError = (t: TFunction, error: unknown): string => t(errorMessageKey(error));

export const hasCode = (error: unknown, code: string): boolean => isApiError(error) && error.code === code;

export const isTotpNeededAtLogin = (error: unknown): boolean =>
  isApiError(error) && error.status === 401 && error.code === TWO_FACTOR_REQUIRED;

export const isTwoFactorEnrolmentRequired = (error: unknown): boolean =>
  isApiError(error) && error.status === 403 && error.code === TWO_FACTOR_REQUIRED;

export const isSessionExpired = (error: unknown): boolean =>
  isApiError(error) && error.status === 401 && error.code !== STEP_UP_REQUIRED && error.code !== TWO_FACTOR_REQUIRED;

export const needsSessionRecheck = (error: unknown): boolean =>
  isSessionExpired(error) || isTwoFactorEnrolmentRequired(error);

export const isStepUpActive = (expiresAt: string | null | undefined, now: number = Date.now()): boolean =>
  expiresAt !== null && expiresAt !== undefined && Date.parse(expiresAt) > now;
