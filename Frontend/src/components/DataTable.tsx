import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { PaginationBar } from "./PaginationBar";
import { Skeleton } from "./Skeleton";
import { Tooltip } from "./Tooltip";
import { useEvenColumns } from "./useEvenColumns";
import { useListTop } from "./useListTop";
import { useLocalPages } from "./useLocalPages";

import type { DataTablePagination } from "./PaginationBar";
import type { RowData } from "@tanstack/react-table";
import type { KeyboardEvent, ReactNode } from "react";

export interface DataTableColumn<T extends RowData> {
  id: string;
  header: string;
  headerTip?: string | undefined;
  cell: (row: T) => ReactNode;
  align?: "left" | "right" | undefined;
  sortable?: boolean | undefined;
  sticky?: boolean | undefined;
  grow?: boolean | undefined;
  growMinWidth?: number | undefined;
  className?: string | undefined;
}

export interface DataTableSort {
  columnId: string;
  direction: "asc" | "desc";
}

export interface DataTableSelection {
  selectedIds: ReadonlySet<string>;
  onChange: (ids: ReadonlySet<string>) => void;
}

export interface DataTableProps<T extends RowData> {
  caption: string;
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  rowLabel?: ((row: T) => string) | undefined;
  status?: "ready" | "loading" | "error" | undefined;
  skeletonRows?: number | undefined;
  sort?: DataTableSort | null | undefined;
  onSortChange?: ((sort: DataTableSort | null) => void) | undefined;
  // For lists that always have a sort: the header flips between the two directions and never clears.
  alwaysSorted?: boolean | undefined;
  onRowClick?: ((row: T) => void) | undefined;
  isRowClickable?: ((row: T) => boolean) | undefined;
  busy?: boolean | undefined;
  layout?: "fill" | "even" | undefined;
  selection?: DataTableSelection | undefined;
  // Pages come from the server when given; pageSize instead splits rows that are all loaded.
  pagination?: DataTablePagination | undefined;
  pageSize?: number | undefined;
  emptyState?: ReactNode | undefined;
  onRetry?: (() => void) | undefined;
  className?: string | undefined;
}

const features = tableFeatures({});

const nextSort = (
  current: DataTableSort | null | undefined,
  columnId: string,
  alwaysSorted: boolean,
): DataTableSort | null => {
  if (current?.columnId !== columnId) return { columnId, direction: "asc" };
  if (current.direction === "asc") return { columnId, direction: "desc" };
  return alwaysSorted ? { columnId, direction: "asc" } : null;
};

// The header sticks under the page header while the page scrolls. A table wider than its frame scrolls sideways, which
// makes the frame its scroll container, so the header stays in place there.
const HEADER_CELL = "sticky top-[var(--sticky-top)] h-[38px] group-data-wide/list:top-auto";

const SORT_ICON = { none: ArrowUpDown, asc: ArrowUp, desc: ArrowDown } as const;
const ARIA_SORT = { none: "none", asc: "ascending", desc: "descending" } as const;

interface HeaderCellProps<T extends RowData> {
  column: DataTableColumn<T>;
  sort: DataTableSort | null | undefined;
  onSortChange: ((sort: DataTableSort | null) => void) | undefined;
  alwaysSorted: boolean;
  stickyLeft: string;
}

function HeaderCell<T extends RowData>({ column, sort, onSortChange, alwaysSorted, stickyLeft }: HeaderCellProps<T>) {
  const { t } = useTranslation("components");
  const interactive = column.sortable === true && onSortChange !== undefined;
  const state = sort?.columnId === column.id ? sort.direction : "none";
  const SortIcon = SORT_ICON[state];
  let content: ReactNode = column.header;
  if (interactive) {
    content = (
      <button
        type="button"
        aria-label={t("table.sort", { column: column.header })}
        onClick={() => {
          onSortChange(nextSort(sort, column.id, alwaysSorted));
        }}
        className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
      >
        {column.header}
        <SortIcon aria-hidden="true" className={cn("size-3", state === "none" ? "opacity-40" : "text-primary")} />
      </button>
    );
  }
  if (column.headerTip) {
    content = (
      <Tooltip content={column.headerTip}>
        <span className="cursor-help">{content}</span>
      </Tooltip>
    );
  }
  return (
    <th
      scope="col"
      aria-sort={column.sortable ? ARIA_SORT[state] : undefined}
      className={cn(
        HEADER_CELL,
        "z-[1] bg-wash px-2.5 text-label font-semibold whitespace-nowrap first:rounded-l-control last:rounded-r-control text-foreground-muted",
        column.align === "right" ? "text-right" : "text-left",
        column.sticky && cn("left-0 z-[2]", stickyLeft),
        column.className,
      )}
    >
      {content}
    </th>
  );
}

export function DataTable<T extends RowData>({
  caption,
  columns,
  rows: allRows,
  getRowId,
  rowLabel,
  status = "ready",
  skeletonRows = 6,
  sort,
  onSortChange,
  alwaysSorted = false,
  onRowClick,
  isRowClickable,
  busy = false,
  layout = "even",
  selection,
  pagination: serverPagination,
  pageSize,
  emptyState,
  onRetry,
  className,
}: DataTableProps<T>) {
  const { t } = useTranslation("components");
  const { t: tc } = useTranslation("common");
  const headerCheckbox = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const tableElement = useRef<HTMLTableElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const local = useLocalPages(
    allRows,
    serverPagination ? undefined : pageSize,
    sort ? `${sort.columnId} ${sort.direction}` : "",
  );
  const rows = local.rows;
  const pagination = serverPagination ?? (status === "ready" ? local.pagination : undefined);
  useListTop(root, pagination?.from);

  const tableColumns = useMemo(() => {
    const helper = createColumnHelper<typeof features, T>();
    return columns.map((column) => helper.display({ id: column.id }));
  }, [columns]);

  const table = useTable({ features, columns: tableColumns, data: rows, getRowId });
  const tableRows = table.getRowModel().rows;
  const columnById = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);

  const selectedCount = selection ? tableRows.filter((row) => selection.selectedIds.has(row.id)).length : 0;
  const allSelected = tableRows.length > 0 && selectedCount === tableRows.length;
  const someSelected = selectedCount > 0 && !allSelected;

  useEffect(() => {
    if (headerCheckbox.current) headerCheckbox.current.indeterminate = someSelected;
  }, [someSelected]);

  const flagged = columns.findIndex((column) => column.grow === true);
  const pinned = columns.findIndex((column) => column.sticky === true);
  useEvenColumns({
    enabled: layout === "even" && status === "ready" && rows.length > 0,
    scroller,
    table: tableElement,
    growIndex: flagged >= 0 ? flagged : Math.max(0, pinned),
    growMinWidth: columns[flagged]?.growMinWidth,
    leadingColumns: selection ? 1 : 0,
  });

  const stickyLeft = selection ? "left-9" : "left-0";
  const columnCount = columns.length + (selection ? 1 : 0);
  const nameOf = (row: T, id: string): string => rowLabel?.(row) ?? id;

  const toggleRow = (id: string): void => {
    if (!selection) return;
    const next = new Set(selection.selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selection.onChange(next);
  };

  const toggleAll = (): void => {
    if (!selection) return;
    selection.onChange(allSelected ? new Set() : new Set(tableRows.map((row) => row.id)));
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, row: T): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onRowClick?.(row);
    }
  };

  let body: ReactNode;
  if (status === "loading") {
    body = Array.from({ length: skeletonRows }, (_, index) => (
      <tr key={index} data-testid="skeleton-row">
        <td colSpan={columnCount} className="h-table-row border-b border-border px-2.5">
          <Skeleton className="h-3.5 w-full" />
        </td>
      </tr>
    ));
  } else if (status === "error") {
    body = (
      <tr>
        <td colSpan={columnCount}>
          <ErrorState onRetry={onRetry} />
        </td>
      </tr>
    );
  } else if (tableRows.length === 0) {
    body = (
      <tr>
        <td colSpan={columnCount}>{emptyState ?? <EmptyState />}</td>
      </tr>
    );
  } else {
    body = tableRows.map((row) => {
      const clickable = onRowClick !== undefined && (isRowClickable?.(row.original) ?? true);
      return (
        <tr
          key={row.id}
          tabIndex={clickable ? 0 : undefined}
          onClick={
            clickable
              ? () => {
                  onRowClick(row.original);
                }
              : undefined
          }
          onKeyDown={
            clickable
              ? (event) => {
                  onRowKeyDown(event, row.original);
                }
              : undefined
          }
          aria-selected={selection ? selection.selectedIds.has(row.id) : undefined}
          className={cn("group transition-opacity", clickable && "cursor-pointer", busy && "opacity-60")}
        >
          {selection ? (
            <td className="sticky left-0 z-[1] h-table-row w-9 border-b border-border bg-surface px-2.5 group-hover:bg-wash">
              <input
                type="checkbox"
                aria-label={t("table.selectRow", { name: nameOf(row.original, row.id) })}
                checked={selection.selectedIds.has(row.id)}
                onChange={() => {
                  toggleRow(row.id);
                }}
                onClick={(event) => {
                  event.stopPropagation();
                }}
                className="size-[15px] accent-primary"
              />
            </td>
          ) : null}
          {row.getAllCells().map((cell) => {
            const column = columnById.get(cell.column.id);
            return (
              <td
                key={cell.id}
                className={cn(
                  "h-table-row border-b border-border px-2.5 text-table whitespace-nowrap group-hover:bg-wash",
                  column?.align === "right" && "num",
                  column?.sticky && cn("sticky z-[1] bg-surface", stickyLeft),
                  column?.className,
                )}
              >
                {column?.cell(row.original)}
              </td>
            );
          })}
        </tr>
      );
    });
  }

  return (
    <div ref={root} className={cn("flex min-w-0 scroll-mt-[var(--sticky-top)] flex-col", className)}>
      {status === "loading" ? (
        <span role="status" className="sr-only">
          {tc("state.loading")}
        </span>
      ) : null}
      <div ref={scroller} className="group/list relative data-wide:overflow-x-auto data-wide:overflow-y-hidden">
        <table
          ref={tableElement}
          aria-busy={status === "loading" || busy || undefined}
          className="w-full border-separate border-spacing-0"
        >
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {selection ? (
                <th scope="col" className={cn(HEADER_CELL, "left-0 z-[2] w-9 rounded-l-control bg-wash px-2.5")}>
                  <input
                    ref={headerCheckbox}
                    type="checkbox"
                    aria-label={t("table.selectAll")}
                    checked={allSelected}
                    onChange={toggleAll}
                    disabled={status !== "ready" || tableRows.length === 0}
                    className="size-[15px] accent-primary"
                  />
                </th>
              ) : null}
              {columns.map((column) => (
                <HeaderCell
                  key={column.id}
                  column={column}
                  sort={sort}
                  onSortChange={onSortChange}
                  alwaysSorted={alwaysSorted}
                  stickyLeft={stickyLeft}
                />
              ))}
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>
      {pagination ? <PaginationBar pagination={pagination} busy={busy} /> : null}
    </div>
  );
}
