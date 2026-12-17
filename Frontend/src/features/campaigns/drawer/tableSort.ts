export type SortDirection = "asc" | "desc";
export type SortValue = number | string | null;

export interface TableSort {
  columnId: string;
  direction: SortDirection;
}

export const PAGE_STEP = 10;

export const compareValues = (left: SortValue, right: SortValue, direction: SortDirection): number => {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  const order =
    typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left).localeCompare(String(right), "vi");
  return direction === "asc" ? order : -order;
};

export const sortRows = <T>(rows: readonly T[], pick: (row: T) => SortValue, direction: SortDirection): readonly T[] =>
  [...rows].sort((left, right) => compareValues(pick(left), pick(right), direction));

export const nextSort = (current: TableSort, columnId: string, firstDirection: SortDirection): TableSort => {
  if (current.columnId !== columnId) return { columnId, direction: firstDirection };
  return { columnId, direction: current.direction === "asc" ? "desc" : "asc" };
};

export const dropOrder = (columns: readonly { id: string; priority: number }[]): string[] =>
  [...columns].sort((left, right) => right.priority - left.priority).map((column) => column.id);

export const nextPageSize = (shown: number, total: number): number => Math.min(shown + PAGE_STEP, total);
