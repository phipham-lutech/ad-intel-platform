import { useRouterState } from "@tanstack/react-router";
import { useState } from "react";

import { cleanFilterSearch } from "../components/filters";

import { activeKeyFor } from "./nav";

import type { FilterSearch } from "../components/filters";

// Insights is read one App at a time, so its filters stay apart from those the other pages share.
export type FilterGroup = "insights" | "shared";

export const filterGroupOf = (pathname: string): FilterGroup =>
  activeKeyFor(pathname) === "insights" ? "insights" : "shared";

const EMPTY = "{}";

const NO_FILTERS = {
  app: undefined,
  os: undefined,
  platform: undefined,
  range: undefined,
  from: undefined,
  to: undefined,
} satisfies FilterSearch;

export interface KeptFilters {
  group: FilterGroup;
  // The filters on screen, as JSON.
  shown: string;
  kept: Readonly<Record<FilterGroup, string>>;
}

export const startKeeping = (group: FilterGroup, shown: string): KeptFilters => ({
  group,
  shown,
  kept: { insights: EMPTY, shared: EMPTY, [group]: shown },
});

// Filters that arrive with a link from the other group are shown but not kept, until the User changes them there.
export const keepFilters = (state: KeptFilters, group: FilterGroup, shown: string): KeptFilters => {
  if (group !== state.group) return { ...state, group, shown };
  if (shown === state.shown) return state;
  return { group, shown, kept: { ...state.kept, [group]: shown } };
};

// Every key is written out: the router would carry over the current value of a key that is left out.
const toSearch = (kept: string): FilterSearch => ({
  ...NO_FILTERS,
  ...cleanFilterSearch(JSON.parse(kept) as Record<string, unknown>),
});

// Returns the filters the menu opens a page with.
export const useKeptFilters = (): ((pathname: string) => FilterSearch) => {
  const group = useRouterState({ select: (state) => filterGroupOf(state.location.pathname) });
  const shown = useRouterState({ select: (state) => JSON.stringify(cleanFilterSearch(state.location.search)) });
  const [state, setState] = useState(() => startKeeping(group, shown));
  const next = keepFilters(state, group, shown);
  if (next !== state) setState(next);
  return (pathname) => toSearch(next.kept[filterGroupOf(pathname)]);
};
