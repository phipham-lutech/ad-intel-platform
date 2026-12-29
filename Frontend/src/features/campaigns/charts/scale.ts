export interface AxisDomain {
  min: number;
  max: number;
  ticks: number[];
}

interface DomainOptions {
  includeZero: boolean;
  tickCount?: number;
}

const NICE_STEPS = [1, 2, 2.5, 5, 10] as const;

const cleanFloat = (value: number): number => Number(value.toPrecision(12));

const niceStep = (rough: number): number => {
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;
  const factor = NICE_STEPS.find((candidate) => candidate >= normalised - 1e-9) ?? 10;
  return factor * magnitude;
};

export const niceDomain = (values: readonly number[], options: DomainOptions): AxisDomain => {
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return { min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1] };
  let low = Math.min(...finite);
  let high = Math.max(...finite);
  if (options.includeZero) {
    low = Math.min(low, 0);
    high = Math.max(high, 0);
  }
  if (low === high) {
    low -= 1;
    high += 1;
  }
  const step = niceStep((high - low) / (options.tickCount ?? 4));
  const min = cleanFloat(Math.floor(low / step) * step);
  const max = cleanFloat(Math.ceil(high / step) * step);
  const count = Math.round((max - min) / step);
  return { min, max, ticks: Array.from({ length: count + 1 }, (_, index) => cleanFloat(min + index * step)) };
};

export const pendingRanges = (values: readonly (number | null)[]): { from: number; to: number }[] => {
  const ranges: { from: number; to: number }[] = [];
  values.forEach((value, index) => {
    if (value !== null) return;
    const last = ranges[ranges.length - 1];
    if (last !== undefined && last.to === index - 1) last.to = index;
    else ranges.push({ from: index, to: index });
  });
  return ranges;
};

const MIN_BLOCK_HEIGHT = 9;
const BLOCKS_PER_TICK = [10, 5, 4, 2];

// The value of one block of a stacked bar: the finest round part of an axis step that is still tall enough to see.
export const blockSize = (domain: AxisDomain, height: number): number => {
  const step = (domain.ticks[1] ?? domain.max) - (domain.ticks[0] ?? domain.min);
  const stepHeight = (step / (domain.max - domain.min || 1)) * height;
  const parts = BLOCKS_PER_TICK.find((count) => stepHeight / count >= MIN_BLOCK_HEIGHT) ?? 1;
  return step / parts;
};
