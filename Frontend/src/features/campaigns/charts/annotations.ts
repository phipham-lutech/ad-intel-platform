export type Placement = "above" | "below";

export interface Annotation {
  index: number;
  placement: Placement;
}

export const annotationsOf = (values: readonly (number | null)[]): Annotation[] => {
  let max = -1;
  let min = -1;
  let last = -1;
  values.forEach((value, index) => {
    if (value === null) return;
    if (max === -1 || value > (values[max] as number)) max = index;
    if (min === -1 || value < (values[min] as number)) min = index;
    last = index;
  });
  if (last === -1) return [];
  const notes = new Map<number, Placement>();
  notes.set(max, "above");
  if (min !== max) notes.set(min, "below");
  if (!notes.has(last)) {
    const previous = values.slice(0, last).findLast((value) => value !== null);
    const falling = previous !== undefined && (values[last] as number) < previous;
    notes.set(last, falling ? "below" : "above");
  }
  return Array.from(notes)
    .map(([index, placement]) => ({ index, placement }))
    .sort((a, b) => a.index - b.index);
};
