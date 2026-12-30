import { useState } from "react";

import type { DataTablePagination } from "./PaginationBar";

interface LocalPages<T> {
  rows: readonly T[];
  pagination: DataTablePagination | undefined;
}

// Pages a list that is already loaded in full. A new resetKey, such as another sort, goes back to the first page.
export const useLocalPages = <T>(rows: readonly T[], pageSize: number | undefined, resetKey: string): LocalPages<T> => {
  const [index, setIndex] = useState(0);
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setIndex(0);
  }
  if (pageSize === undefined || rows.length <= pageSize) return { rows, pagination: undefined };

  const last = Math.ceil(rows.length / pageSize) - 1;
  const page = Math.min(index, last);
  const start = page * pageSize;
  const shown = rows.slice(start, start + pageSize);
  return {
    rows: shown,
    pagination: {
      from: start + 1,
      to: start + shown.length,
      total: rows.length,
      hasPrevious: page > 0,
      hasNext: page < last,
      onPrevious: () => {
        setIndex(page - 1);
      },
      onNext: () => {
        setIndex(page + 1);
      },
    },
  };
};
