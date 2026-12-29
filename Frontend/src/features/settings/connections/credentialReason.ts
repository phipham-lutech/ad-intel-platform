import { ApiError } from "../../../app/api";

import type { TFunction } from "i18next";

export const platformCode = (error: unknown): string | null => {
  if (!(error instanceof ApiError)) return null;
  const code = error.params["platform_error_code"];
  return typeof code === "string" || typeof code === "number" ? String(code) : null;
};

// What the error code means and what to do about it, or null for a code the app does not know.
export const credentialReason = (t: TFunction, code: string): string | null =>
  t(`credentials.reasons.${code}`, { ns: "settingsConnections", defaultValue: "" }) || null;
