import { ApiError } from "../../../../app/api";

import { StepUpCancelled } from "./StepUp";

import type { TFunction } from "i18next";

export const isCancelled = (error: unknown): boolean => error instanceof StepUpCancelled;

export const errorMessage = (t: TFunction, error: unknown): string => {
  if (error instanceof ApiError) {
    return t(`errors.${error.code}`, {
      ns: "settingsCommon",
      defaultValue: t("errors.generic", { ns: "settingsCommon" }),
    });
  }
  return t("errors.generic", { ns: "settingsCommon" });
};

export const errorCode = (error: unknown): string | undefined => (error instanceof ApiError ? error.code : undefined);
