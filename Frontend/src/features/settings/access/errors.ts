import { ApiError } from "../../../api/client";

import type { TFunction } from "i18next";

export class StepUpCancelled extends Error {
  constructor() {
    super("STEP_UP_CANCELLED");
    this.name = "StepUpCancelled";
  }
}

export const errorCodeOf = (error: unknown): string => (error instanceof ApiError ? error.code : "UNKNOWN_ERROR");

export const errorMessage = (t: TFunction<"settingsAccess">, error: unknown): string =>
  t(`errors.${errorCodeOf(error)}`, { defaultValue: t("errors.UNKNOWN_ERROR") });
