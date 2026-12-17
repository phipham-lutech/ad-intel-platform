import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";

import { STREAMS } from "./figures";

import type { FigureColumn } from "./SortableFigureTable";

const SUB_CELL = "h-8 border-b border-border bg-background px-2.5 text-label whitespace-nowrap";
const STREAM_LABEL = { ad: "drawer.table.ads", iap: "drawer.table.iap", sub: "drawer.table.sub" } as const;

export type SplitColumn<T> = FigureColumn<T> & { fullLabel: string };

interface SplitRowsProps<T> {
  id: string;
  row: T;
  columns: readonly SplitColumn<T>[];
}

export function SplitRows<T>({ id, row, columns }: SplitRowsProps<T>) {
  const { t } = useTranslation("campaigns");
  return (
    <>
      {STREAMS.map((stream, index) => (
        <tr key={stream} id={index === 0 ? id : undefined} data-split-row={stream}>
          <th scope="row" className={cn(SUB_CELL, "pl-10 text-left font-normal text-foreground-muted")}>
            {t(STREAM_LABEL[stream])}
          </th>
          {columns.map((column) => (
            <td key={column.id} data-col={column.id} className={cn(SUB_CELL, "num text-foreground-muted")}>
              {column.split?.(row, stream) ?? null}
            </td>
          ))}
        </tr>
      ))}
      <tr data-chip-row="">
        <td
          data-full-row=""
          colSpan={columns.length + 1}
          className={cn(SUB_CELL, "h-auto py-1.5 pl-10 whitespace-normal text-foreground-muted")}
        >
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            {columns.map((column) => (
              <span key={column.id} data-chip={column.id} className="inline-flex items-baseline gap-1.5">
                {column.fullLabel}
                <span className="num text-table text-foreground">{column.cell(row)}</span>
              </span>
            ))}
          </span>
        </td>
      </tr>
    </>
  );
}
