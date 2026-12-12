import { useState } from "react";

import { niceDomain } from "./scale";
import { useElementWidth } from "./useElementWidth";

import type { AxisDomain } from "./scale";
import type { PointerEvent } from "react";

type Axis = "left" | "right";

export interface ChartSeries {
  key: string;
  label: string;
  type: "bar" | "line";
  color: string;
  axis?: Axis | undefined;
  values: readonly (number | null)[];
  format: (value: number) => string;
  negativeColor?: string | undefined;
  dashed?: boolean | undefined;
}

export interface ChartShade {
  from: number;
  to: number;
}

export interface ChartReference {
  value: number;
  label: string;
  color: string;
  axis?: Axis | undefined;
}

interface SeriesChartProps {
  categories: readonly string[];
  series: readonly ChartSeries[];
  ariaLabel: string;
  tableHeader: string;
  pendingText: string;
  axisFormat: { left: (value: number) => string; right?: ((value: number) => string) | undefined };
  height?: number | undefined;
  shades?: readonly ChartShade[] | undefined;
  references?: readonly ChartReference[] | undefined;
}

const FALLBACK_WIDTH = 640;
const PAD = { left: 52, top: 10, bottom: 24, rightBare: 12, rightAxis: 52 };
const MAX_BAR_WIDTH = 14;
const POINT_LIMIT = 12;
const LABEL_SLOT = 44;

const TICK = { fontSize: 11, fill: "var(--foreground-muted)" } as const;

const axisOf = (series: ChartSeries): Axis => series.axis ?? "left";

const buildDomain = (
  series: readonly ChartSeries[],
  references: readonly ChartReference[],
  axis: Axis,
): AxisDomain | null => {
  const onAxis = series.filter((item) => axisOf(item) === axis);
  const refs = references.filter((item) => (item.axis ?? "left") === axis);
  if (onAxis.length === 0) return null;
  const values = [
    ...onAxis.flatMap((item) => item.values.filter((value): value is number => value !== null)),
    ...refs.map((item) => item.value),
  ];
  return niceDomain(values, { includeZero: onAxis.some((item) => item.type === "bar") });
};

const linePath = (values: readonly (number | null)[], x: (index: number) => number, y: (v: number) => number) => {
  let path = "";
  let open = false;
  values.forEach((value, index) => {
    if (value === null) {
      open = false;
      return;
    }
    path += `${open ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    open = true;
  });
  return path;
};

export function SeriesChart({
  categories,
  series,
  ariaLabel,
  tableHeader,
  pendingText,
  axisFormat,
  height = 260,
  shades = [],
  references = [],
}: SeriesChartProps) {
  const [ref, measured] = useElementWidth();
  const [active, setActive] = useState<number | null>(null);

  const width = measured > 0 ? measured : FALLBACK_WIDTH;
  const left = buildDomain(series, references, "left");
  const right = buildDomain(series, references, "right");
  const padRight = right ? PAD.rightAxis : PAD.rightBare;
  const plotWidth = Math.max(width - PAD.left - padRight, 1);
  const plotHeight = Math.max(height - PAD.top - PAD.bottom, 1);
  const count = Math.max(categories.length, 1);
  const band = plotWidth / count;

  const x = (index: number): number => PAD.left + (index + 0.5) * band;
  const scaleFor = (axis: Axis): ((value: number) => number) => {
    const domain = (axis === "left" ? left : right) ?? left ?? { min: 0, max: 1, ticks: [] };
    return (value) => PAD.top + plotHeight * (1 - (value - domain.min) / (domain.max - domain.min));
  };
  const yLeft = scaleFor("left");
  const baseline = (axis: Axis): number => scaleFor(axis)(0);

  const labelStep = Math.max(1, Math.ceil(LABEL_SLOT / band));
  const showPoints = categories.length <= POINT_LIMIT;
  const barSeries = series.filter((item) => item.type === "bar");
  const barWidth = Math.min(band * 0.62, MAX_BAR_WIDTH) / Math.max(barSeries.length, 1);

  const onMove = (event: PointerEvent<SVGRectElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - box.left) / band);
    setActive(index >= 0 && index < categories.length ? index : null);
  };

  const activeCategory = active === null ? undefined : categories[active];
  const flip = active !== null && x(active) > width / 2;

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      <svg role="img" aria-label={ariaLabel} width={width} height={height} className="block overflow-visible">
        {shades.map((shade) => (
          <rect
            key={`${String(shade.from)}-${String(shade.to)}`}
            data-testid="chart-shade"
            x={PAD.left + shade.from * band}
            y={PAD.top}
            width={(shade.to - shade.from + 1) * band}
            height={plotHeight}
            fill="var(--surface-muted)"
            stroke="var(--foreground-subtle)"
            strokeDasharray="4 3"
            strokeWidth={1}
          />
        ))}
        {(left?.ticks ?? []).map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={PAD.left + plotWidth}
              y1={yLeft(tick)}
              y2={yLeft(tick)}
              stroke={tick === 0 ? "var(--border-strong)" : "var(--border)"}
            />
            <text x={PAD.left - 8} y={yLeft(tick)} textAnchor="end" dominantBaseline="middle" {...TICK}>
              {axisFormat.left(tick)}
            </text>
          </g>
        ))}
        {(right?.ticks ?? []).map((tick) => (
          <text
            key={tick}
            x={PAD.left + plotWidth + 8}
            y={scaleFor("right")(tick)}
            textAnchor="start"
            dominantBaseline="middle"
            {...TICK}
          >
            {(axisFormat.right ?? axisFormat.left)(tick)}
          </text>
        ))}
        {categories.map((category, index) =>
          index % labelStep === 0 ? (
            <text key={category + String(index)} x={x(index)} y={height - 6} textAnchor="middle" {...TICK}>
              {category}
            </text>
          ) : null,
        )}
        {references.map((reference) => {
          const y = scaleFor(reference.axis ?? "left")(reference.value);
          return (
            <g key={reference.label}>
              <line
                x1={PAD.left}
                x2={PAD.left + plotWidth}
                y1={y}
                y2={y}
                stroke={reference.color}
                strokeDasharray="2 3"
                strokeWidth={1.5}
              />
              <text x={PAD.left + 4} y={y - 4} {...TICK} fill={reference.color}>
                {reference.label}
              </text>
            </g>
          );
        })}
        {barSeries.map((item, seriesIndex) => {
          const y = scaleFor(axisOf(item));
          const zero = baseline(axisOf(item));
          return (
            <g key={item.key}>
              {item.values.map((value, index) => {
                if (value === null) return null;
                const top = y(value);
                const offset = (seriesIndex - (barSeries.length - 1) / 2) * barWidth;
                return (
                  <rect
                    key={categories[index] ?? index}
                    data-testid={`bar-${item.key}`}
                    x={x(index) + offset - barWidth / 2}
                    y={Math.min(top, zero)}
                    width={barWidth}
                    height={Math.max(Math.abs(zero - top), 1)}
                    rx={2}
                    fill={value < 0 && item.negativeColor !== undefined ? item.negativeColor : item.color}
                  />
                );
              })}
            </g>
          );
        })}
        {series
          .filter((item) => item.type === "line")
          .map((item) => {
            const y = scaleFor(axisOf(item));
            return (
              <g key={item.key}>
                <path
                  data-testid={`line-${item.key}`}
                  d={linePath(item.values, x, y)}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={2}
                  strokeDasharray={item.dashed ? "5 4" : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {showPoints
                  ? item.values.map((value, index) =>
                      value === null ? null : (
                        <circle key={categories[index] ?? index} cx={x(index)} cy={y(value)} r={3} fill={item.color} />
                      ),
                    )
                  : null}
              </g>
            );
          })}
        {active === null ? null : (
          <line
            x1={x(active)}
            x2={x(active)}
            y1={PAD.top}
            y2={PAD.top + plotHeight}
            stroke="var(--foreground-subtle)"
          />
        )}
        <rect
          data-testid="chart-hit"
          x={PAD.left}
          y={PAD.top}
          width={plotWidth}
          height={plotHeight}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => {
            setActive(null);
          }}
        />
      </svg>
      {active !== null && activeCategory !== undefined ? (
        <div
          role="presentation"
          data-testid="chart-tooltip"
          className="num pointer-events-none absolute z-10 min-w-32 rounded-badge bg-foreground px-2.5 py-1.5 text-caption text-white shadow-menu"
          style={{ top: PAD.top, left: x(active), transform: `translateX(${flip ? "calc(-100% - 10px)" : "10px"})` }}
        >
          <p className="font-medium">{activeCategory}</p>
          {series.map((item) => {
            const value = item.values[active];
            return (
              <p key={item.key} className="mt-0.5 flex items-center gap-1.5">
                <span aria-hidden="true" className="size-2 rounded-[2px]" style={{ background: item.color }} />
                <span className="opacity-80">{item.label}</span>
                <span className="ml-auto pl-3">
                  {value === null || value === undefined ? pendingText : item.format(value)}
                </span>
              </p>
            );
          })}
        </div>
      ) : null}
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <thead>
          <tr>
            <th scope="col">{tableHeader}</th>
            {series.map((item) => (
              <th key={item.key} scope="col">
                {item.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {categories.map((category, index) => (
            <tr key={category + String(index)}>
              <th scope="row">{category}</th>
              {series.map((item) => {
                const value = item.values[index];
                return (
                  <td key={item.key}>{value === null || value === undefined ? pendingText : item.format(value)}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
