export interface DiffRow {
  key: string;
  before: string | null;
  after: string | null;
}

const render = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));

export const diffRecords = (
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): DiffRow[] => {
  const left = before ?? {};
  const right = after ?? {};
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  const rows: DiffRow[] = [];
  for (const key of keys) {
    const hasBefore = key in left;
    const hasAfter = key in right;
    const beforeText = hasBefore ? render(left[key]) : null;
    const afterText = hasAfter ? render(right[key]) : null;
    if (beforeText !== afterText) rows.push({ key, before: beforeText, after: afterText });
  }
  return rows;
};
