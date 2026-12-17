import { useLayoutEffect } from "react";

import type { RefObject } from "react";

const GROUP_EDGE = "border-l";

const fits = (wrapper: HTMLElement, table: HTMLTableElement): boolean =>
  table.getBoundingClientRect().width <= wrapper.clientWidth + 1;

const showColumns = (table: HTMLTableElement, hidden: ReadonlySet<string>): void => {
  const heads = Array.from(table.querySelectorAll<HTMLTableCellElement>("th[data-col]"));
  const cellsOf = (id: string): HTMLElement[] => Array.from(table.querySelectorAll<HTMLElement>(`[data-col="${id}"]`));
  const seenGroups = new Set<string>();
  for (const head of heads) {
    const id = head.dataset["col"] ?? "";
    const group = head.dataset["group"] ?? "";
    const isHidden = hidden.has(id);
    const opensGroup = !isHidden && !seenGroups.has(group);
    if (!isHidden) seenGroups.add(group);
    for (const cell of cellsOf(id)) {
      cell.style.display = isHidden ? "none" : "";
      cell.classList.toggle(GROUP_EDGE, opensGroup);
    }
  }
  for (const groupHead of table.querySelectorAll<HTMLTableCellElement>("th[data-group-head]")) {
    const span = heads.filter(
      (head) => head.dataset["group"] === groupHead.dataset["groupHead"] && !hidden.has(head.dataset["col"] ?? ""),
    ).length;
    groupHead.colSpan = Math.max(span, 1);
    groupHead.style.display = span === 0 ? "none" : "";
  }
  for (const chip of table.querySelectorAll<HTMLElement>("[data-chip]")) {
    chip.style.display = hidden.has(chip.dataset["chip"] ?? "") ? "" : "none";
  }
  for (const chipRow of table.querySelectorAll<HTMLElement>("tr[data-chip-row]")) {
    chipRow.style.display = hidden.size > 0 ? "" : "none";
  }
  for (const cell of table.querySelectorAll<HTMLTableCellElement>("td[data-full-row]")) {
    cell.colSpan = heads.length - hidden.size + 1;
  }
};

export const fitColumns = (wrapper: HTMLElement, table: HTMLTableElement, dropOrder: readonly string[]): void => {
  const hidden = new Set<string>();
  showColumns(table, hidden);
  if (wrapper.clientWidth === 0) return;
  for (const id of dropOrder) {
    if (fits(wrapper, table)) return;
    hidden.add(id);
    showColumns(table, hidden);
  }
};

export const useFitColumns = (
  wrapper: RefObject<HTMLElement | null>,
  table: RefObject<HTMLTableElement | null>,
  dropOrder: readonly string[],
): void => {
  const orderKey = dropOrder.join("|");
  useLayoutEffect(() => {
    if (wrapper.current !== null && table.current !== null) fitColumns(wrapper.current, table.current, dropOrder);
  });
  useLayoutEffect(() => {
    const element = wrapper.current;
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    const order = orderKey.split("|");
    const observer = new ResizeObserver(() => {
      if (table.current !== null) fitColumns(element, table.current, order);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [wrapper, table, orderKey]);
};
