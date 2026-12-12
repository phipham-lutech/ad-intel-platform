import { useSearch } from "@tanstack/react-router";

import { parseFilters } from "../../components/filters";

import type { FilterState } from "../../components/filters";

export const useGlobalFilters = (): FilterState => {
  const search: Record<string, unknown> = useSearch({ strict: false });
  return parseFilters(search);
};
