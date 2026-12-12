import { ApiError } from "../../api/client";

import type { TFunction } from "i18next";

export const errorCodeOf = (error: unknown): string | undefined => (error instanceof ApiError ? error.code : undefined);

export const errorTitle = (t: TFunction<"creatives">, error: unknown): string => {
  const code = errorCodeOf(error);
  return t(`errors.${code ?? "generic"}`, { defaultValue: t("errors.generic") });
};
