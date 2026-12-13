export interface KeyedRow {
  row: unknown;
  sortKey: string;
}

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

export function inFixedOrder<T extends { sortKey: string }>(entries: readonly T[]): T[] {
  return [...entries].sort((left, right) => compareText(left.sortKey, right.sortKey));
}
