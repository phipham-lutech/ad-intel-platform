import { useCampaigns } from "../../app/api";
import { useCursorPages } from "../../app/useCursorPages";

import type { Schemas } from "../../api/client";
import type { PageSize } from "../../app/urlFilters";
import type { FilterState } from "../../components/filters";
import type { Label } from "../../components/LabelBadge";

export interface ListSort {
  key: Schemas["CampaignSort"];
  order: Schemas["SortOrder"];
}

export const DEFAULT_SORT: ListSort = { key: "spend", order: "desc" };

export const useCampaignList = (
  filters: FilterState,
  label: Label | "all",
  sort: ListSort,
  search: string,
  pageSize: PageSize,
) => {
  const pages = useCursorPages(JSON.stringify([filters, label, sort, search, pageSize]));
  const query = useCampaigns(filters, {
    label: label === "all" ? undefined : label,
    sort: sort.key,
    order: sort.order,
    cursor: pages.cursor,
    q: search,
    limit: pageSize,
  });

  return {
    query,
    fetchingPage: query.isFetching && query.isPlaceholderData,
    pagination: pages.paginate(query.data, pageSize),
  };
};
