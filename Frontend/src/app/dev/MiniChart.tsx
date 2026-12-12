import type { Schemas } from "../../api/client";

interface MiniChartProps {
  series: readonly Schemas["OverviewDailyPoint"][];
  label: string;
  height?: number;
}

const WIDTH = 600;
const PAD = 8;

const scale = (values: readonly (number | null)[]): ((value: number) => number) => {
  const present = values.filter((value): value is number => value !== null);
  const min = Math.min(...present);
  const max = Math.max(...present);
  const span = max - min || 1;
  return (value) => (value - min) / span;
};

const toPoints = (values: readonly (number | null)[], height: number, normalise: (v: number) => number): string[] => {
  const step = values.length > 1 ? (WIDTH - PAD * 2) / (values.length - 1) : 0;
  return values.flatMap((value, index) =>
    value === null
      ? []
      : [`${(PAD + index * step).toFixed(1)},${(height - PAD - normalise(value) * (height - PAD * 2)).toFixed(1)}`],
  );
};

export function MiniChart({ series, label, height = 220 }: MiniChartProps) {
  const spend = series.map((point) => Number(point.spend));
  const roas = series.map((point) => (point.roas_d7.pending ? null : Number(point.roas_d7.value)));
  const spendPoints = toPoints(spend, height, scale(spend));
  const roasPoints = toPoints(roas, height, scale(roas));
  const immature = roas.findIndex((value) => value === null);
  const step = series.length > 1 ? (WIDTH - PAD * 2) / (series.length - 1) : 0;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(WIDTH)} ${String(height)}`}
      preserveAspectRatio="none"
      className="w-full"
      style={{ height }}
    >
      {immature >= 0 ? (
        <rect
          x={PAD + (immature - 0.5) * step}
          y={PAD}
          width={Math.max(WIDTH - PAD - (PAD + (immature - 0.5) * step), 0)}
          height={height - PAD * 2}
          fill="var(--surface-muted)"
          stroke="var(--foreground-subtle)"
          strokeDasharray="4 3"
        />
      ) : null}
      <polygon
        points={`${PAD},${String(height - PAD)} ${spendPoints.join(" ")} ${String(PAD + (series.length - 1) * step)},${String(height - PAD)}`}
        fill="var(--accent-light)"
        opacity="0.25"
      />
      <polyline
        points={spendPoints.join(" ")}
        fill="none"
        stroke="var(--primary)"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
      <polyline
        points={roasPoints.join(" ")}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
