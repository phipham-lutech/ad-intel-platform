import { useEffect, useLayoutEffect, useRef } from "react";

import type { RefObject } from "react";

export const EDGE_PADDING = 12;
export const MIN_COLUMN_GAP = 24;
const DEFAULT_GROW_MIN = 180;
const DEFAULT_GROW_MAX = 480;
const GROW_MIN_SHARE = 0.3;

export interface CellInset {
  left: number;
  right: number;
}

export interface EvenColumnLayout {
  gap: number;
  insets: readonly CellInset[];
  widths: readonly number[];
  tableWidth: number;
}

interface EvenColumnsOptions {
  enabled: boolean;
  scroller: RefObject<HTMLDivElement | null>;
  table: RefObject<HTMLTableElement | null>;
  growIndex: number;
  growMinWidth?: number | undefined;
  leadingColumns?: number | undefined;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

export const planEvenColumns = (
  contents: readonly number[],
  available: number,
  growIndex: number,
  growMinWidth: number = DEFAULT_GROW_MIN,
  growMaxWidth: number = DEFAULT_GROW_MAX,
): EvenColumnLayout => {
  const capped = contents.map((width, index) => (index === growIndex ? Math.min(width, growMaxWidth) : width));
  const visible = capped.flatMap((width, index) => (width >= 0 ? [index] : []));
  const first = visible[0];
  const last = visible[visible.length - 1];
  const total = sum(capped.map((width) => Math.max(0, width)));
  const spare = available - total - 2 * EDGE_PADDING;
  const gap = visible.length > 1 ? Math.max(MIN_COLUMN_GAP, spare / (visible.length - 1)) : 0;

  const insets = capped.map((width, index): CellInset => {
    if (width < 0) return { left: 0, right: 0 };
    return { left: index === first ? EDGE_PADDING : gap / 2, right: index === last ? EDGE_PADDING : gap / 2 };
  });
  const widths = capped.map((width, index) => {
    const inset = insets[index] ?? { left: 0, right: 0 };
    return width < 0 ? 0 : width + inset.left + inset.right;
  });

  const overflow = sum(widths) - available;
  const grow = widths[growIndex];
  if (overflow > 0 && grow !== undefined) {
    widths[growIndex] = Math.max(Math.min(grow, growMinWidth), grow - overflow);
  }
  const rest = available - sum(widths);
  if (rest > 0 && last !== undefined) widths[last] = (widths[last] ?? 0) + rest;

  return { gap, insets, widths, tableWidth: Math.max(available, sum(widths)) };
};

const cellsOf = (table: HTMLTableElement): HTMLTableCellElement[][] =>
  Array.from(table.rows, (row) => Array.from(row.cells));

const px = (value: number): string => `${String(value)}px`;

const resetLayout = (table: HTMLTableElement): void => {
  table.style.tableLayout = "";
  table.style.width = "";
  for (const row of cellsOf(table)) {
    for (const cell of row) {
      cell.style.paddingLeft = "";
      cell.style.paddingRight = "";
      cell.style.width = "";
      cell.style.minWidth = "";
      cell.style.maxWidth = "";
      cell.style.overflow = "";
      cell.style.textOverflow = "";
    }
  }
};

// A wider minimum gives way on narrow screens, where the pinned name would otherwise hide the figures.
export const growMinimum = (wanted: number, available: number): number =>
  Math.max(DEFAULT_GROW_MIN, Math.min(wanted, available * GROW_MIN_SHARE));

const applyLayout = (
  scroller: HTMLDivElement,
  table: HTMLTableElement,
  growIndex: number,
  growMinWidth: number,
  leading: number,
): void => {
  const rows = cellsOf(table).map((row) => row.slice(leading));
  const fixed = Array.from(table.rows[0]?.cells ?? []).slice(0, leading);
  const headers = rows[0] ?? [];
  const available = scroller.clientWidth - sum(fixed.map((cell) => cell.getBoundingClientRect().width));
  if (scroller.clientWidth === 0 || headers.length === 0) {
    resetLayout(table);
    return;
  }

  table.style.tableLayout = "auto";
  table.style.width = "max-content";
  for (const row of rows) {
    for (const cell of row) {
      cell.style.paddingLeft = "0px";
      cell.style.paddingRight = "0px";
      cell.style.width = "auto";
      cell.style.minWidth = "0";
      cell.style.maxWidth = "none";
    }
  }

  const natural = headers.map((header) => header.getBoundingClientRect().width);
  if (natural.every((width) => width === 0)) {
    resetLayout(table);
    return;
  }
  const hidden = headers.map((header) => getComputedStyle(header).display === "none");
  const contents = natural.map((width, index) => (hidden[index] ? -1 : width));
  const plan = planEvenColumns(contents, available, growIndex, growMinimum(growMinWidth, available));

  table.style.tableLayout = "fixed";
  table.style.width = px(plan.tableWidth + sum(fixed.map((cell) => cell.getBoundingClientRect().width)));
  headers.forEach((header, index) => {
    header.style.width = px(plan.widths[index] ?? 0);
  });
  for (const row of rows) {
    row.forEach((cell, index) => {
      const inset = plan.insets[index] ?? { left: 0, right: 0 };
      cell.style.paddingLeft = px(inset.left);
      cell.style.paddingRight = px(inset.right);
      if (row !== headers) cell.style.width = "";
      cell.style.overflow = index === growIndex ? "hidden" : "";
      cell.style.textOverflow = index === growIndex ? "ellipsis" : "";
    });
  }
};

export const useEvenColumns = ({
  enabled,
  scroller,
  table,
  growIndex,
  growMinWidth = DEFAULT_GROW_MIN,
  leadingColumns = 0,
}: EvenColumnsOptions): void => {
  const latest = useRef({ enabled, growIndex, growMinWidth, leadingColumns });

  const run = useRef(() => {
    const element = table.current;
    const container = scroller.current;
    if (!element || !container) return;
    const options = latest.current;
    if (options.enabled) {
      applyLayout(container, element, options.growIndex, options.growMinWidth, options.leadingColumns);
    } else resetLayout(element);
    // The frame is a scroll container only while it has to be: any other time the page scrolls and the header follows.
    container.toggleAttribute("data-wide", element.offsetWidth > container.clientWidth + 1);
  });

  useLayoutEffect(() => {
    latest.current = { enabled, growIndex, growMinWidth, leadingColumns };
    run.current();
  });

  useEffect(() => {
    const container = scroller.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    let width = container.clientWidth;
    const observer = new ResizeObserver(() => {
      if (container.clientWidth === width) return;
      width = container.clientWidth;
      run.current();
    });
    observer.observe(container);
    if ("fonts" in document) {
      void document.fonts.ready.then(() => {
        run.current();
      });
    }
    return () => {
      observer.disconnect();
    };
  }, [scroller]);
};
