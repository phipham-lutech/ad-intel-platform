import { ATTRIBUTE_ORDER, decimal, metricNumber } from "../attribute-intel/model";

import type { CreativeCost, CreativeCostGroup } from "../attribute-intel/model";

const MAX_NAMED = 3;

export type Answer = "make_more" | "no_install" | "none_compared" | "no_labels" | "too_few" | "no_difference";

export const isThin = (group: CreativeCostGroup): boolean => group.verdict === "too_few";

export const cheaperKinds = (data: CreativeCost): CreativeCostGroup[] =>
  data.groups.filter((group) => group.verdict === "cheaper").slice(0, MAX_NAMED);

export const pricierKinds = (data: CreativeCost): CreativeCostGroup[] =>
  data.groups
    .filter((group) => group.verdict === "pricier")
    .slice(-MAX_NAMED)
    .reverse();

export const answerOf = (data: CreativeCost): Answer => {
  if (metricNumber(data.total.platform_cpi) === null) return "no_install";
  if (data.total.compared === 0) return "none_compared";
  if (data.groups.length === 0) return "no_labels";
  if (data.groups.some((group) => group.verdict === "cheaper")) return "make_more";
  return data.groups.every(isThin) ? "too_few" : "no_difference";
};

export const unlabelledAttributes = (data: CreativeCost): string[] => {
  const labelled = new Map(data.coverage.map((entry) => [entry.attribute, entry.labelled]));
  return ATTRIBUTE_ORDER.filter((attribute) => (labelled.get(attribute) ?? 0) === 0);
};

// 0.7 of the App's CPI is 0.3 cheaper; a positive gap means dearer.
export const gapOf = (ratio: string | null): number | null => {
  const value = decimal(ratio);
  return value === null ? null : value - 1;
};
