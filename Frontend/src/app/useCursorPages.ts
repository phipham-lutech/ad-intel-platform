import { useState } from "react";

import { PAGE_SIZES } from "./urlFilters";

import type { DataTablePagination } from "../components/PaginationBar";
import type { PageSize } from "./urlFilters";

interface PageStack {
  signature: string;
  cursors: string[];
}

interface CursorPage {
  items: readonly unknown[];
  next_cursor?: string | null | undefined;
}

// Page position of a cursor-paged list. Any change of `signature` (filters, sort, page size) returns to page one.
export const useCursorPages = (signature: string) => {
  const [stack, setStack] = useState<PageStack>({ signature, cursors: [] });
  const cursors = stack.signature === signature ? stack.cursors : [];
  const page = cursors.length;

  const goFirst = (): void => {
    setStack({ signature, cursors: [] });
  };

  const paginate = (data: CursorPage | undefined, pageSize: PageSize) => {
    const nextCursor = data?.next_cursor ?? null;
    const count = data?.items.length ?? 0;
    const from = count === 0 ? 0 : page * pageSize + 1;
    return {
      from,
      to: from === 0 ? 0 : from + count - 1,
      page,
      hasPrevious: page > 0,
      hasNext: nextCursor !== null,
      onNext: () => {
        if (nextCursor !== null) setStack({ signature, cursors: [...cursors, nextCursor] });
      },
      onPrevious: () => {
        setStack({ signature, cursors: cursors.slice(0, -1) });
      },
      onFirst: goFirst,
    } satisfies DataTablePagination;
  };

  return { cursor: cursors[page - 1], page, goFirst, paginate };
};

export const pageSizeControl = (value: PageSize, onChange: (next: number) => void) => ({
  value,
  options: PAGE_SIZES,
  onChange,
});
