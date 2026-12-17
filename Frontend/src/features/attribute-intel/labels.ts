import { HOOK_ATTRIBUTE, humanizeSlug, UNKNOWN_VALUE } from "./model";

import type { TFunction } from "i18next";

export const valueLabel = (ta: TFunction<"attributeIntel">, attribute: string, value: string): string => {
  if (value === UNKNOWN_VALUE) return ta("unknown");
  if (attribute === HOOK_ATTRIBUTE) return ta(`band.${value}`, { defaultValue: humanizeSlug(value) });
  return humanizeSlug(value);
};

export const rankingLabel = (ta: TFunction<"attributeIntel">, ranking: string): string =>
  ta(`ranking.${ranking}`, { defaultValue: ranking });
