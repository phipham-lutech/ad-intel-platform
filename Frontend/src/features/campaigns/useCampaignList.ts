import { useState } from "react";

import { useCampaigns } from "../../app/api";

import type { Schemas } from "../../api/client";
import type { FilterState } from "../../components/filters";
import type { Label } from "../../components/LabelBadge";

export const PAGE_SIZES = [15, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 25;

export const isPageSize = (value: unknown): value is PageSize => PAGE_SIZES.some((size) => size === value);

export interface ListSort {
  key: Schemas["CampaignSort"];
  order: Schemas["SortOrder"];
}

export const DEFAULT_SORT: ListSort = { key: "spend", order: "desc" };

interface PageStack {
  signature: string;
  cursors: string[];
}

export const useCampaignList = (
  filters: FilterState,
  label: Label | "all",
  sort: ListSort,
  search: string,
  pageSize: PageSize,
) => {
  const signature = JSON.stringify([filters, label, sort, search, pageSize]);
  const [stack, setStack] = useState<PageStack>({ signature, cursors: [] });
  const cursors = stack.signature === signature ? stack.cursors : [];
  const cursor = cursors[cursors.length - 1];

  const query = useCampaigns(filters, {
    label: label === "all" ? undefined : label,
    sort: sort.key,
    order: sort.order,
    cursor,
    q: search,
    limit: pageSize,
  });

  const nextCursor = query.data?.next_cursor ?? null;
  const page = cursors.length;

  return {
    query,
    page,
    hasPrevious: page > 0,
    hasNext: nextCursor !== null,
    fetchingPage: query.isFetching && query.isPlaceholderData,
    goNext: () => {
      if (nextCursor !== null) setStack({ signature, cursors: [...cursors, nextCursor] });
    },
    goPrevious: () => {
      setStack({ signature, cursors: cursors.slice(0, -1) });
    },
    goFirst: () => {
      setStack({ signature, cursors: [] });
    },
  };
};
