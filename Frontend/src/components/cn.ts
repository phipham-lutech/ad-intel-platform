import { clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

import type { ClassValue } from "clsx";

const TYPE_SIZES = ["page", "section", "kpi", "body", "table", "label", "caption"];

const merge = extendTailwindMerge({
  extend: { theme: { spacing: ["control", "table-row"] }, classGroups: { "font-size": [{ text: TYPE_SIZES }] } },
});

export const cn = (...inputs: ClassValue[]): string => merge(clsx(inputs));
