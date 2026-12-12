import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { cn } from "./cn";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { Skeleton } from "./Skeleton";
import { Tooltip } from "./Tooltip";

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

export interface DataTablePagination {
  from: number;
  to: number;
  total?: number | undefined;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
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
  onRowClick?: ((row: T) => void) | undefined;
  selection?: DataTableSelection | undefined;
  pagination?: DataTablePagination | undefined;
  emptyState?: ReactNode | undefined;
  onRetry?: (() => void) | undefined;
  className?: string | undefined;
}

const features = tableFeatures({});

const nextSort = (current: DataTableSort | null | undefined, columnId: string): DataTableSort | null => {
  if (current?.columnId !== columnId) return { columnId, direction: "asc" };
  return current.direction === "asc" ? { columnId, direction: "desc" } : null;
};

const SORT_ICON = { none: ArrowUpDown, asc: ArrowUp, desc: ArrowDown } as const;
const ARIA_SORT = { none: "none", asc: "ascending", desc: "descending" } as const;

interface HeaderCellProps<T extends RowData> {
  column: DataTableColumn<T>;
  sort: DataTableSort | null | undefined;
  onSortChange: ((sort: DataTableSort | null) => void) | undefined;
  stickyLeft: string;
}

function HeaderCell<T extends RowData>({ column, sort, onSortChange, stickyLeft }: HeaderCellProps<T>) {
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
          onSortChange(nextSort(sort, column.id));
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
        "sticky top-0 z-[1] h-9 border-b border-border bg-surface-muted px-2.5 text-label whitespace-nowrap text-foreground-muted",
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
  rows,
  getRowId,
  rowLabel,
  status = "ready",
  skeletonRows = 6,
  sort,
  onSortChange,
  onRowClick,
  selection,
  pagination,
  emptyState,
  onRetry,
  className,
}: DataTableProps<T>) {
  const { t } = useTranslation("components");
  const { t: tc } = useTranslation("common");
  const headerCheckbox = useRef<HTMLInputElement>(null);

  const tableColumns = useMemo(() => {
    const helper = createColumnHelper<typeof features, T>();
    return columns.map((column) => helper.display({ id: column.id, cell: ({ row }) => column.cell(row.original) }));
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
        <td colSpan={columnCount} className="h-[var(--table-row-height)] border-b border-border px-2.5">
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
    body = tableRows.map((row) => (
      <tr
        key={row.id}
        tabIndex={onRowClick ? 0 : undefined}
        onClick={
          onRowClick
            ? () => {
                onRowClick(row.original);
              }
            : undefined
        }
        onKeyDown={
          onRowClick
            ? (event) => {
                onRowKeyDown(event, row.original);
              }
            : undefined
        }
        aria-selected={selection ? selection.selectedIds.has(row.id) : undefined}
        className={cn("group", onRowClick && "cursor-pointer")}
      >
        {selection ? (
          <td className="sticky left-0 z-[1] h-[var(--table-row-height)] w-9 border-b border-border bg-surface px-2.5 group-hover:bg-background">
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
                "h-[var(--table-row-height)] border-b border-border px-2.5 text-table whitespace-nowrap group-hover:bg-background",
                column?.align === "right" && "num",
                column?.sticky && cn("sticky z-[1] bg-surface", stickyLeft),
                column?.className,
              )}
            >
              <table.FlexRender cell={cell} />
            </td>
          );
        })}
      </tr>
    ));
  }

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      {status === "loading" ? (
        <span role="status" className="sr-only">
          {tc("state.loading")}
        </span>
      ) : null}
      <div className="relative max-h-[70vh] overflow-auto">
        <table aria-busy={status === "loading" || undefined} className="w-full border-separate border-spacing-0">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {selection ? (
                <th
                  scope="col"
                  className="sticky top-0 left-0 z-[2] h-9 w-9 border-b border-border bg-surface-muted px-2.5"
                >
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
                  stickyLeft={stickyLeft}
                />
              ))}
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>
      {pagination ? (
        <div className="flex items-center gap-2 px-4 py-2.5 text-label font-normal text-foreground-muted">
          <span className="num !text-left">
            {`${String(pagination.from)}–${String(pagination.to)}${pagination.total === undefined ? "" : ` / ${String(pagination.total)}`}`}
          </span>
          <div className="ml-auto flex gap-1">
            <Button variant="ghost" disabled={!pagination.hasPrevious} onClick={pagination.onPrevious}>
              {t("table.previous")}
            </Button>
            <Button variant="ghost" disabled={!pagination.hasNext} onClick={pagination.onNext}>
              {t("table.next")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
