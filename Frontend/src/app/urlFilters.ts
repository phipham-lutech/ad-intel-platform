import { useMatches, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { DEFAULT_FILTERS, filtersToSearch, LISTING_RANGE, parseFilters } from "../components/filters";
import { isLabel } from "../components/LabelBadge";

import type { FilterSearch, FilterState, RangePreset } from "../components/filters";
import type { Label } from "../components/LabelBadge";

export const PAGE_SIZES = [15, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 25;
export const MAX_QUERY_LENGTH = 120;

const SEARCH_DEBOUNCE_MS = 300;

export const isPageSize = (value: unknown): value is PageSize => PAGE_SIZES.some((size) => size === value);

export interface ListSearch {
  label?: Label | undefined;
  q?: string | undefined;
  size?: PageSize | undefined;
}

export const parseListSearch = (search: Record<string, unknown>): ListSearch => {
  const { label, q } = search;
  const size = Number(search["size"]);
  return {
    ...(isLabel(label) ? { label } : {}),
    ...(typeof q === "string" && q.trim() !== "" ? { q: q.slice(0, MAX_QUERY_LENGTH) } : {}),
    ...(isPageSize(size) ? { size } : {}),
  };
};

type SearchPatch = Record<string, unknown>;

const useSearchPatch = () => {
  const navigate = useNavigate();
  const search: Record<string, unknown> = useSearch({ strict: false });
  const patch = (next: SearchPatch, replace = false): void => {
    void navigate({ to: ".", search: (previous: SearchPatch) => ({ ...previous, ...next }), replace });
  };
  return { search, patch };
};

const LISTING_RANGE_PATH_PATTERN = /^\/(campaigns|creatives|insights)(\/|$)/;

export const defaultRangeFor = (pathname: string): RangePreset =>
  LISTING_RANGE_PATH_PATTERN.test(pathname) ? LISTING_RANGE : "30d";

// A range the User picked stays in the URL, so it follows them to pages with another default.
export const nextFilterSearch = (
  search: Readonly<Record<string, unknown>>,
  next: FilterState,
  defaultRange: RangePreset,
): FilterSearch => {
  const picked = search["range"] !== undefined || search["from"] !== undefined;
  return filtersToSearch(next, picked ? null : defaultRange);
};

// Reads the matches on screen, not the location, which already points at the next page while that page loads.
const useDefaultRange = (): RangePreset =>
  useMatches({ select: (matches) => defaultRangeFor(matches.at(-1)?.pathname ?? "/") });

export const useUrlFilters = () => {
  const { search, patch } = useSearchPatch();
  const defaultRange = useDefaultRange();
  return {
    filters: parseFilters(search, defaultRange),
    defaultRange,
    setFilters: (next: FilterState) => {
      patch({ ...nextFilterSearch(search, next, defaultRange) });
    },
    clear: () => {
      patch({ ...filtersToSearch(DEFAULT_FILTERS) });
    },
  };
};

// A text field kept in the URL: typing is debounced, and Back or a shared link writes the field in turn.
export const useUrlText = (key: string) => {
  const { search, patch } = useSearchPatch();
  const raw = search[key];
  const value = typeof raw === "string" ? raw : "";
  const [draft, setDraft] = useState(value);
  const [settled, setSettled] = useState(value);
  const latestPatch = useRef(patch);

  useEffect(() => {
    latestPatch.current = patch;
  });

  if (value !== settled) {
    setSettled(value);
    if (value !== draft.trim() && settled === draft.trim()) setDraft(value);
  }

  useEffect(() => {
    const next = draft.trim();
    if (next === settled) return;
    const timer = setTimeout(() => {
      latestPatch.current({ [key]: next === "" ? undefined : next }, true);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, key, settled]);

  return { value, draft, setDraft };
};

export const useListFilters = (ownKeys: readonly string[] = []) => {
  const { search, patch } = useSearchPatch();
  const { label, size = DEFAULT_PAGE_SIZE } = parseListSearch(search);
  const text = useUrlText("q");
  const defaultRange = useDefaultRange();

  return {
    filters: parseFilters(search, defaultRange),
    defaultRange,
    label: label ?? ("all" as const),
    search: text.value,
    draft: text.draft,
    pageSize: size,
    setDraft: text.setDraft,
    patch,
    setFilters: (next: FilterState) => {
      patch({ ...nextFilterSearch(search, next, defaultRange) });
    },
    setLabel: (next: Label | "all") => {
      patch({ label: next === "all" ? undefined : next });
    },
    setPageSize: (next: number) => {
      if (isPageSize(next)) patch({ size: next === DEFAULT_PAGE_SIZE ? undefined : next }, true);
    },
    clear: () => {
      text.setDraft("");
      patch({
        ...filtersToSearch(DEFAULT_FILTERS),
        label: undefined,
        q: undefined,
        ...Object.fromEntries(ownKeys.map((key) => [key, undefined])),
      });
    },
  };
};

const ROW_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export const parseRowId = (value: unknown): string | undefined =>
  typeof value === "string" && ROW_ID_PATTERN.test(value) ? value : undefined;

export const useUrlDrawer = (key: "campaign" | "creative") => {
  const { search, patch } = useSearchPatch();
  const router = useRouter();
  const openedHere = useRef(false);
  const openId = parseRowId(search[key]);
  const [shownId, setShownId] = useState(openId);
  if (openId !== undefined && openId !== shownId) setShownId(openId);

  return {
    openId,
    shownId,
    open: (id: string) => {
      openedHere.current = true;
      patch({ [key]: id });
    },
    close: () => {
      if (openedHere.current) {
        openedHere.current = false;
        router.history.back();
        return;
      }
      patch({ [key]: undefined }, true);
    },
  };
};
