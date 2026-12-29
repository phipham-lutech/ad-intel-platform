import { ApiError } from "../../../api/client";

import type { TFunction } from "i18next";

export class StepUpCancelled extends Error {
  constructor() {
    super("STEP_UP_CANCELLED");
    this.name = "StepUpCancelled";
  }
}

export const errorCodeOf = (error: unknown): string => (error instanceof ApiError ? error.code : "UNKNOWN_ERROR");

const paramsOf = (error: unknown): Record<string, unknown> => {
  if (!(error instanceof ApiError)) return {};
  return Object.fromEntries(
    Object.entries(error.params).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : value]),
  );
};

export const errorMessage = (t: TFunction<"settingsAccess">, error: unknown): string =>
  t(`errors.${errorCodeOf(error)}`, { ...paramsOf(error), defaultValue: t("errors.UNKNOWN_ERROR") });
