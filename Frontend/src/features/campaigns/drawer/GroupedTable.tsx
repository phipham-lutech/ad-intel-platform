import { cn } from "../../../components/cn";
import { Tooltip } from "../../../components/Tooltip";

import type { ReactNode } from "react";

export interface FigureColumn<T> {
  id: string;
  header: string;
  tip?: string | undefined;
  cell: (row: T) => ReactNode;
}

export interface ColumnGroup<T> {
  id: string;
  label: string;
  columns: readonly FigureColumn<T>[];
}

interface GroupedTableProps<T> {
  caption: string;
  firstHeader: string;
  firstCell: (row: T) => ReactNode;
  totalLabel: string;
  groups: readonly ColumnGroup<T>[];
  total: T;
  rows: readonly T[];
  getRowId: (row: T) => string;
}

const GROUP_ROW = "sticky top-0 h-8";
const HEADER_ROW = "sticky top-8 h-9";
const TOTAL_ROW = "sticky top-[68px]";
const CELL = "h-9 border-b border-border px-2.5 text-table whitespace-nowrap";

function HeaderText({ column }: { column: FigureColumn<unknown> }) {
  if (column.tip === undefined) return <>{column.header}</>;
  return (
    <Tooltip content={column.tip}>
      <span tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">
        {column.header}
      </span>
    </Tooltip>
  );
}

export function GroupedTable<T>({
  caption,
  firstHeader,
  firstCell,
  totalLabel,
  groups,
  total,
  rows,
  getRowId,
}: GroupedTableProps<T>) {
  const edge = (groupIndex: number, columnIndex: number): string | false =>
    columnIndex === 0 && groupIndex >= 0 && "border-l border-border";

  const cells = (row: T, rowClass: string) =>
    groups.map((group, groupIndex) =>
      group.columns.map((column, columnIndex) => (
        <td key={`${group.id}-${column.id}`} className={cn(CELL, "num", rowClass, edge(groupIndex, columnIndex))}>
          {column.cell(row)}
        </td>
      )),
    );

  return (
    <div className="max-h-[min(560px,70vh)] overflow-auto">
      <table className="w-full border-separate border-spacing-0">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th
              rowSpan={2}
              scope="col"
              className={cn(
                "sticky top-0 left-0 z-[3] border-b border-border bg-surface-muted px-2.5 text-left align-bottom",
                "pb-2.5 text-label whitespace-nowrap text-foreground-muted",
              )}
            >
              {firstHeader}
            </th>
            {groups.map((group) => (
              <th
                key={group.id}
                scope="colgroup"
                colSpan={group.columns.length}
                className={cn(
                  GROUP_ROW,
                  "z-[2] border-b border-l border-border bg-surface-muted px-2.5 text-left text-label text-foreground",
                )}
              >
                {group.label}
              </th>
            ))}
          </tr>
          <tr>
            {groups.map((group, groupIndex) =>
              group.columns.map((column, columnIndex) => (
                <th
                  key={`${group.id}-${column.id}`}
                  scope="col"
                  className={cn(
                    HEADER_ROW,
                    "z-[2] border-b border-border bg-surface-muted px-2.5 text-right text-label whitespace-nowrap",
                    "font-normal text-foreground-muted",
                    edge(groupIndex, columnIndex),
                  )}
                >
                  <HeaderText column={column as FigureColumn<unknown>} />
                </th>
              )),
            )}
          </tr>
          <tr data-testid="total-row">
            <th
              scope="row"
              className={cn(TOTAL_ROW, CELL, "left-0 z-[3] border-b-border-strong bg-surface text-left font-semibold")}
            >
              {totalLabel}
            </th>
            {cells(total, cn(TOTAL_ROW, "z-[2] border-b-border-strong bg-surface font-semibold"))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getRowId(row)} className="group">
              <th
                scope="row"
                className={cn(CELL, "sticky left-0 z-[1] bg-surface text-left font-medium group-hover:bg-background")}
              >
                {firstCell(row)}
              </th>
              {cells(row, "group-hover:bg-background")}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
