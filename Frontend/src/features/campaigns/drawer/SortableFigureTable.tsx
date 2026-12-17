import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react";
import { Fragment, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { Tooltip } from "../../../components/Tooltip";

import { useFitColumns } from "./fitColumns";
import { SplitRows } from "./SplitRows";
import { PAGE_STEP, dropOrder, nextPageSize, nextSort, sortRows } from "./tableSort";

import type { Stream } from "./figures";
import type { SortDirection, SortValue, TableSort } from "./tableSort";
import type { ReactNode } from "react";

export interface FigureColumn<T> {
  id: string;
  header: string;
  tip?: string | undefined;
  cell: (row: T) => ReactNode;
  sortValue: (row: T) => SortValue;
  priority?: number | undefined;
  split?: ((row: T, stream: Stream) => ReactNode) | undefined;
}

export interface ColumnGroup<T> {
  id: string;
  label: string;
  columns: readonly FigureColumn<T>[];
}

export interface FirstColumn<T> {
  header: string;
  cell: (row: T) => ReactNode;
  sortValue: (row: T) => SortValue;
  direction: SortDirection;
  name: (row: T) => string;
}

interface FigureTableProps<T> {
  caption: string;
  first: FirstColumn<T>;
  totalLabel: string;
  groups: readonly ColumnGroup<T>[];
  total: T;
  rows: readonly T[];
  getRowId: (row: T) => string;
}

type TableColumn<T> = FigureColumn<T> & { priority: number; group: string };

const FIRST_ID = "first";
const DEFAULT_SORT: TableSort = { columnId: "spend", direction: "desc" };
const SORT_ICON = { none: ArrowUpDown, asc: ArrowUp, desc: ArrowDown } as const;
const ARIA_SORT = { none: "none", asc: "ascending", desc: "descending" } as const;
const CELL = "h-9 border-b border-border px-2.5 text-table whitespace-nowrap";
const HEAD = "border-b border-border bg-surface-muted px-2.5 text-label whitespace-nowrap";

interface SortHeaderProps {
  label: string;
  fullLabel: string;
  tip?: string | undefined;
  state: SortDirection | "none";
  align: "left" | "right";
  onSort: () => void;
}

function SortHeader({ label, fullLabel, tip, state, align, onSort }: SortHeaderProps) {
  const { t } = useTranslation("campaigns");
  const Icon = SORT_ICON[state];
  const icon = (
    <Icon aria-hidden="true" className={cn("size-3 shrink-0", state === "none" ? "opacity-40" : "text-primary")} />
  );
  const button = (
    <button
      type="button"
      aria-label={t("drawer.table.sortBy", { column: fullLabel })}
      onClick={onSort}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1 rounded-badge hover:text-foreground",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        state !== "none" && "text-foreground",
      )}
    >
      {align === "right" ? icon : null}
      <span className={cn(tip !== undefined && "underline decoration-dotted underline-offset-2")}>{label}</span>
      {align === "left" ? icon : null}
    </button>
  );
  return tip === undefined ? button : <Tooltip content={tip}>{button}</Tooltip>;
}

const tableColumnsOf = <T,>(groups: readonly ColumnGroup<T>[]): TableColumn<T>[] =>
  groups.flatMap((group) =>
    group.columns.flatMap((column) =>
      column.priority === undefined ? [] : [{ ...column, priority: column.priority, group: group.id }],
    ),
  );

export function FigureTable<T>({ caption, first, totalLabel, groups, total, rows, getRowId }: FigureTableProps<T>) {
  const { t } = useTranslation("campaigns");
  const baseId = useId();
  const [sort, setSort] = useState<TableSort>(DEFAULT_SORT);
  const [shown, setShown] = useState(PAGE_STEP);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const wrapperRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);

  const tableColumns = tableColumnsOf(groups);
  useFitColumns(wrapperRef, tableRef, dropOrder(tableColumns));
  const visibleCount = Math.min(shown, rows.length);
  const tableGroups = groups
    .map((group) => ({ ...group, columns: tableColumns.filter((column) => column.group === group.id) }))
    .filter((group) => group.columns.length > 0);
  const splitColumns = tableGroups.flatMap((group) =>
    group.columns.map((column) => ({ ...column, fullLabel: `${group.label} ${column.header}` })),
  );

  const sortColumn = tableColumns.find((column) => column.id === sort.columnId);
  const pick = sortColumn?.sortValue ?? first.sortValue;
  const sorted = sortRows(rows, pick, sort.direction);
  const page = sorted.slice(0, visibleCount);

  const stateOf = (columnId: string): SortDirection | "none" => (sort.columnId === columnId ? sort.direction : "none");
  const sortBy = (columnId: string, firstDirection: SortDirection): void => {
    setSort((current) => nextSort(current, columnId, firstDirection));
  };
  const toggle = (id: string): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const collapse = (): void => {
    setShown(PAGE_STEP);
    wrapperRef.current?.scrollIntoView({ block: "nearest" });
  };

  const cells = (row: T, rowClass: string) =>
    tableGroups.map((group) =>
      group.columns.map((column) => (
        <td key={column.id} data-col={column.id} className={cn(CELL, "num", rowClass)}>
          {column.cell(row)}
        </td>
      )),
    );

  const sortedLabel = sortColumn
    ? `${groups.find((group) => group.id === sortColumn.group)?.label ?? ""} ${sortColumn.header}`.trim()
    : first.header;
  const direction = t(sort.direction === "asc" ? "drawer.table.sortAsc" : "drawer.table.sortDesc");

  return (
    <div>
      <div ref={wrapperRef} className="overflow-x-clip">
        <table ref={tableRef} className="w-full border-separate border-spacing-0">
          <caption className="sr-only">
            {t("drawer.table.sortedCaption", { caption, column: sortedLabel, direction })}
          </caption>
          <thead>
            <tr>
              <th
                rowSpan={2}
                scope="col"
                aria-sort={ARIA_SORT[stateOf(FIRST_ID)]}
                className={cn(HEAD, "pb-2.5 pl-3 text-left align-bottom font-normal text-foreground-muted")}
              >
                <SortHeader
                  label={first.header}
                  fullLabel={first.header}
                  state={stateOf(FIRST_ID)}
                  align="left"
                  onSort={() => {
                    sortBy(FIRST_ID, first.direction);
                  }}
                />
              </th>
              {tableGroups.map((group) => (
                <th
                  key={group.id}
                  data-group-head={group.id}
                  scope="colgroup"
                  colSpan={group.columns.length}
                  className={cn(HEAD, "h-8 border-l text-left font-semibold text-foreground")}
                >
                  {group.label}
                </th>
              ))}
            </tr>
            <tr>
              {tableGroups.map((group) =>
                group.columns.map((column) => (
                  <th
                    key={column.id}
                    data-col={column.id}
                    data-group={group.id}
                    scope="col"
                    aria-sort={ARIA_SORT[stateOf(column.id)]}
                    className={cn(HEAD, "h-9 text-right font-normal text-foreground-muted")}
                  >
                    <SortHeader
                      label={column.header}
                      fullLabel={`${group.label} ${column.header}`}
                      tip={column.tip}
                      state={stateOf(column.id)}
                      align="right"
                      onSort={() => {
                        sortBy(column.id, "desc");
                      }}
                    />
                  </th>
                )),
              )}
            </tr>
            <tr data-testid="total-row">
              <th scope="row" className={cn(CELL, "border-b-border-strong bg-surface pl-3 text-left font-semibold")}>
                <span className="pl-6">{totalLabel}</span>
              </th>
              {cells(total, "border-b-border-strong bg-surface font-semibold")}
            </tr>
          </thead>
          <tbody>
            {page.map((row) => {
              const id = getRowId(row);
              const open = expanded.has(id);
              const detailId = `${baseId}-${id}`;
              return (
                <Fragment key={id}>
                  <tr
                    className="group cursor-pointer"
                    onClick={() => {
                      if (globalThis.getSelection()?.toString()) return;
                      toggle(id);
                    }}
                  >
                    <th
                      scope="row"
                      className={cn(
                        CELL,
                        "pl-3 text-left font-medium group-hover:bg-background",
                        open && "bg-background",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={open ? detailId : undefined}
                          aria-label={t("drawer.table.expand", { name: first.name(row) })}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggle(id);
                          }}
                          className={cn(
                            "grid size-5 shrink-0 cursor-pointer place-items-center rounded-badge text-foreground-subtle",
                            "hover:bg-surface-muted hover:text-foreground",
                            "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
                          )}
                        >
                          <ChevronRight
                            aria-hidden="true"
                            className={cn(
                              "size-3.5 transition-transform motion-reduce:transition-none",
                              open && "rotate-90",
                            )}
                          />
                        </button>
                        {first.cell(row)}
                      </span>
                    </th>
                    {cells(row, cn("group-hover:bg-background", open && "bg-background"))}
                  </tr>
                  {open ? <SplitRows id={detailId} row={row} columns={splitColumns} /> : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE_STEP ? (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <span className="num !text-left text-caption text-foreground-muted">
            {t("drawer.table.showing", { shown: visibleCount, total: rows.length })}
          </span>
          <div className="ml-auto flex items-center gap-1">
            {visibleCount > PAGE_STEP ? (
              <Button variant="ghost" onClick={collapse} className="h-7 px-2.5 text-label">
                {t("drawer.table.less")}
              </Button>
            ) : null}
            {visibleCount < rows.length ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setShown(nextPageSize(visibleCount, rows.length));
                }}
                className="h-7 px-2.5 text-label"
              >
                {t("drawer.table.more", { count: Math.min(PAGE_STEP, rows.length - visibleCount) })}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
