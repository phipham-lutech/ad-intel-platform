import { describe, expect, it } from "vitest";

import { ApiError } from "../../api/client";

import {
  errorMessageKey,
  isSessionExpired,
  isStepUpActive,
  isTotpNeededAtLogin,
  isTwoFactorEnrolmentRequired,
} from "./errors";
import { loginPathFor, mustSetUpTwoFactor, safeRedirect } from "./paths";

describe("safeRedirect", () => {
  it.each([
    ["/campaigns", "/campaigns"],
    ["/campaigns?app=x", "/campaigns?app=x"],
    ["//evil.example", "/"],
    ["https://evil.example", "/"],
    ["/\\evil", "/"],
    ["/login", "/"],
    [undefined, "/"],
    [42, "/"],
  ])("maps %s to %s", (input, expected) => {
    expect(safeRedirect(input)).toBe(expected);
  });
});

describe("loginPathFor", () => {
  it("encodes the current location", () => {
    expect(loginPathFor("/campaigns?app=a b")).toBe("/login?redirect=%2Fcampaigns%3Fapp%3Da%20b");
    expect(loginPathFor("/")).toBe("/login");
  });
});

describe("mustSetUpTwoFactor", () => {
  it("is true only when required and not yet enabled", () => {
    expect(mustSetUpTwoFactor({ two_factor_required: true, two_factor_enabled: false })).toBe(true);
    expect(mustSetUpTwoFactor({ two_factor_required: true, two_factor_enabled: true })).toBe(false);
    expect(mustSetUpTwoFactor({ two_factor_required: false, two_factor_enabled: false })).toBe(false);
  });
});

describe("error mapping", () => {
  it("maps known codes, unknown codes and non-API errors to i18n keys", () => {
    expect(errorMessageKey(new ApiError("ACCOUNT_LOCKED", {}, 423))).toBe("errors.ACCOUNT_LOCKED");
    expect(errorMessageKey(new ApiError("SOMETHING_ELSE", {}, 500))).toBe("errors.UNKNOWN_ERROR");
    expect(errorMessageKey(new TypeError("Failed to fetch"))).toBe("errors.NETWORK");
  });

  it("treats 401 without STEP_UP_REQUIRED as an expired session", () => {
    expect(isSessionExpired(new ApiError("UNAUTHENTICATED", {}, 401))).toBe(true);
    expect(isSessionExpired(new ApiError("STEP_UP_REQUIRED", {}, 401))).toBe(false);
    expect(isSessionExpired(new ApiError("X", {}, 500))).toBe(false);
    expect(isSessionExpired(new ApiError("TWO_FACTOR_REQUIRED", {}, 401))).toBe(false);
  });

  it("tells the login TOTP step apart from the 2FA enrolment lock by HTTP status", () => {
    const loginStep = new ApiError("TWO_FACTOR_REQUIRED", {}, 401);
    const enrolment = new ApiError("TWO_FACTOR_REQUIRED", {}, 403);
    expect(isTotpNeededAtLogin(loginStep)).toBe(true);
    expect(isTotpNeededAtLogin(enrolment)).toBe(false);
    expect(isTwoFactorEnrolmentRequired(enrolment)).toBe(true);
    expect(isTwoFactorEnrolmentRequired(loginStep)).toBe(false);
    expect(isTwoFactorEnrolmentRequired(new ApiError("FORBIDDEN", {}, 403))).toBe(false);
  });

  it("evaluates the step-up window", () => {
    const now = Date.parse("2026-12-13T10:00:00Z");
    expect(isStepUpActive("2026-12-13T10:05:00Z", now)).toBe(true);
    expect(isStepUpActive("2026-12-13T09:59:00Z", now)).toBe(false);
    expect(isStepUpActive(null, now)).toBe(false);
  });
});
