export interface Point {
  x: number;
  y: number;
}

const sign = (value: number): number => (value < 0 ? -1 : 1);

const fmt = (value: number): string => value.toFixed(1);

const innerTangent = (prev: Point, point: Point, next: Point): number => {
  const h0 = point.x - prev.x;
  const h1 = next.x - point.x;
  const s0 = (point.y - prev.y) / h0;
  const s1 = (next.y - point.y) / h1;
  const p = (s0 * h1 + s1 * h0) / (h0 + h1);
  return (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
};

const edgeTangent = (from: Point, to: Point, neighbour: number): number => {
  const h = to.x - from.x;
  return h === 0 ? neighbour : (3 * ((to.y - from.y) / h) - neighbour) / 2;
};

const tangentsOf = (points: readonly Point[]): number[] => {
  const tangents = points.map((point, index) => {
    const prev = points[index - 1];
    const next = points[index + 1];
    return prev === undefined || next === undefined ? 0 : innerTangent(prev, point, next);
  });
  const last = points.length - 1;
  const [first, second] = [points[0], points[1]];
  const [beforeLast, lastPoint] = [points[last - 1], points[last]];
  if (first && second) tangents[0] = edgeTangent(first, second, tangents[1] ?? 0);
  if (beforeLast && lastPoint) tangents[last] = edgeTangent(beforeLast, lastPoint, tangents[last - 1] ?? 0);
  return tangents;
};

export const smoothPath = (points: readonly Point[]): string => {
  const first = points[0];
  if (first === undefined || points.length < 2) return "";
  if (points.length === 2) {
    const second = points[1] as Point;
    return `M${fmt(first.x)},${fmt(first.y)}L${fmt(second.x)},${fmt(second.y)}`;
  }
  const tangents = tangentsOf(points);
  let path = `M${fmt(first.x)},${fmt(first.y)}`;
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1] as Point;
    const to = points[index] as Point;
    const dx = (to.x - from.x) / 3;
    const c1y = from.y + dx * (tangents[index - 1] ?? 0);
    const c2y = to.y - dx * (tangents[index] ?? 0);
    path += `C${fmt(from.x + dx)},${fmt(c1y)},${fmt(to.x - dx)},${fmt(c2y)},${fmt(to.x)},${fmt(to.y)}`;
  }
  return path;
};

export const areaPath = (points: readonly Point[], baseline: number): string => {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined || points.length < 2) return "";
  return `${smoothPath(points)}L${fmt(last.x)},${fmt(baseline)}L${fmt(first.x)},${fmt(baseline)}Z`;
};

export const runsOf = (
  values: readonly (number | null)[],
  x: (index: number) => number,
  y: (value: number) => number,
): Point[][] => {
  const runs: Point[][] = [];
  let current: Point[] = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (current.length > 0) runs.push(current);
      current = [];
      return;
    }
    current.push({ x: x(index), y: y(value) });
  });
  if (current.length > 0) runs.push(current);
  return runs;
};

export const barPath = (left: number, width: number, top: number, zero: number, radius: number): string => {
  const direction = top <= zero ? 1 : -1;
  const end = Math.abs(zero - top) < 1 ? zero - direction : top;
  const r = Math.min(radius, width / 2, Math.abs(zero - end));
  const right = left + width;
  return [
    `M${fmt(left)},${fmt(zero)}`,
    `V${fmt(end + direction * r)}`,
    `Q${fmt(left)},${fmt(end)},${fmt(left + r)},${fmt(end)}`,
    `H${fmt(right - r)}`,
    `Q${fmt(right)},${fmt(end)},${fmt(right)},${fmt(end + direction * r)}`,
    `V${fmt(zero)}Z`,
  ].join("");
};

// A dashed segment across each run of missing values, from the last point before it to the first point after it.
// Missing values at the start or the end of the series have no second point, so they get no segment.
export const gapsOf = (
  values: readonly (number | null)[],
  x: (index: number) => number,
  y: (value: number) => number,
): { x1: number; y1: number; x2: number; y2: number }[] => {
  const gaps: { x1: number; y1: number; x2: number; y2: number }[] = [];
  let lastIndex: number | null = null;
  values.forEach((value, index) => {
    if (value === null) return;
    if (lastIndex !== null && index - lastIndex > 1) {
      const prev = values[lastIndex] as number;
      gaps.push({ x1: x(lastIndex), y1: y(prev), x2: x(index), y2: y(value) });
    }
    lastIndex = index;
  });
  return gaps;
};

// A bar drawn as a stack of blocks of `size` each, with a gap between them; the top block is as
// tall as the part of a block that is left.
export const blocksPath = (
  left: number,
  width: number,
  value: number,
  size: number,
  y: (value: number) => number,
  gap = 2,
): string => {
  const direction = value < 0 ? -1 : 1;
  const total = Math.abs(value);
  const right = left + width;
  let path = "";
  for (let from = 0; from < total; from += size) {
    const near = y(direction * from) - (direction * gap) / 2;
    const far = y(direction * Math.min(from + size, total)) + (from + size < total ? (direction * gap) / 2 : 0);
    const [top, bottom] = [Math.min(near, far), Math.max(near, far)];
    if ((near - far) * direction <= 0) continue;
    const r = Math.min(2, (bottom - top) / 2, width / 2);
    path += [
      `M${fmt(left + r)},${fmt(top)}H${fmt(right - r)}`,
      `Q${fmt(right)},${fmt(top)},${fmt(right)},${fmt(top + r)}V${fmt(bottom - r)}`,
      `Q${fmt(right)},${fmt(bottom)},${fmt(right - r)},${fmt(bottom)}H${fmt(left + r)}`,
      `Q${fmt(left)},${fmt(bottom)},${fmt(left)},${fmt(bottom - r)}V${fmt(top + r)}`,
      `Q${fmt(left)},${fmt(top)},${fmt(left + r)},${fmt(top)}Z`,
    ].join("");
  }
  return path;
};
