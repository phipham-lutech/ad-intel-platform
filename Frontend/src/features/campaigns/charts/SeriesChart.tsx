import { useId, useState } from "react";

import { annotationsOf } from "./annotations";
import { ChartTooltip } from "./ChartTooltip";
import { areaPath, barPath, blocksPath, gapsOf, runsOf, smoothPath } from "./curve";
import { blockSize, niceDomain } from "./scale";
import { useElementWidth } from "./useElementWidth";

import type { TooltipRow } from "./ChartTooltip";
import type { AxisDomain } from "./scale";
import type { KeyboardEvent, PointerEvent } from "react";

export interface ChartSeries {
  key: string;
  label: string;
  type: "bar" | "line";
  color: string;
  pane?: number | undefined;
  values: readonly (number | null)[];
  format: (value: number) => string;
  negativeColor?: string | undefined;
  annotate?: boolean | undefined;
  area?: boolean | undefined;
}

export interface ChartShade {
  from: number;
  to: number;
}

export interface ChartReference {
  value: number;
  label: string;
}

export interface ChartPane {
  format: (value: number) => string;
  label?: string | undefined;
  weight?: number | undefined;
  // Draws the bars of the pane as stacks of equal blocks; gives the text that says what one block is worth.
  blocks?: ((size: string) => string) | undefined;
  // Named on the title line of the pane, clear of the data, so a pane with references needs a label.
  references?: readonly ChartReference[] | undefined;
}

interface SeriesChartProps {
  categories: readonly string[];
  series: readonly ChartSeries[];
  panes: readonly ChartPane[];
  ariaLabel: string;
  tableHeader: string;
  pendingText: string;
  height?: number | undefined;
  shades?: readonly ChartShade[] | undefined;
  shadeLabel?: string | undefined;
  extraTooltipRows?: ((index: number) => readonly TooltipRow[]) | undefined;
}

interface PaneLayout {
  config: ChartPane;
  top: number;
  height: number;
  domain: AxisDomain;
  y: (value: number) => number;
  block: number | null;
}

const FALLBACK_WIDTH = 640;
const PAD = { left: 52, right: 16, top: 14, labelledTop: 26, bottom: 24 };
const PANE_GAP = 38;
const MAX_BAR_WIDTH = 20;
const BAR_RADIUS = 3;
const DOT_MIN_BAND = 14;
const LABEL_SLOT = 44;
const EDGE = 28;
const SHADE_LABEL_WIDTH = 72;

const TICK = { fontSize: 11, fill: "var(--foreground-muted)" } as const;
const VALUE_TEXT = {
  fontSize: 11,
  fontWeight: 600,
  fill: "var(--foreground)",
  stroke: "var(--surface)",
  strokeWidth: 3,
  strokeLinejoin: "round",
  paintOrder: "stroke",
} as const;

const paneOf = (series: ChartSeries): number => series.pane ?? 0;

const layoutPanes = (panes: readonly ChartPane[], series: readonly ChartSeries[], height: number): PaneLayout[] => {
  const top = panes.some((pane) => pane.label !== undefined) ? PAD.labelledTop : PAD.top;
  const available = Math.max(height - top - PAD.bottom - PANE_GAP * (panes.length - 1), 1);
  const totalWeight = panes.reduce((sum, pane) => sum + (pane.weight ?? 1), 0);
  let cursor = top;
  return panes.map((config, index) => {
    const paneHeight = (available * (config.weight ?? 1)) / totalWeight;
    const own = series.filter((item) => paneOf(item) === index);
    const values = [
      ...own.flatMap((item) => item.values.filter((value): value is number => value !== null)),
      ...(config.references ?? []).map((reference) => reference.value),
    ];
    const domain = niceDomain(values, {
      includeZero: own.some((item) => item.type === "bar"),
      tickCount: Math.min(5, Math.max(2, Math.round(paneHeight / 40))),
    });
    const paneTop = cursor;
    cursor += paneHeight + PANE_GAP;
    const span = domain.max - domain.min || 1;
    return {
      config,
      top: paneTop,
      height: paneHeight,
      domain,
      y: (value) => paneTop + paneHeight * (1 - (value - domain.min) / span),
      block: config.blocks === undefined ? null : blockSize(domain, paneHeight),
    };
  });
};

const anchorFor = (cx: number, left: number, right: number): "start" | "middle" | "end" => {
  if (cx > right - EDGE) return "end";
  if (cx < left + EDGE) return "start";
  return "middle";
};

const formatted = (item: ChartSeries, index: number, pendingText: string): string => {
  const value = item.values[index];
  return value === null || value === undefined ? pendingText : item.format(value);
};

export function SeriesChart({
  categories,
  series,
  panes,
  ariaLabel,
  tableHeader,
  pendingText,
  height = 260,
  shades = [],
  shadeLabel,
  extraTooltipRows,
}: SeriesChartProps) {
  const [ref, measured] = useElementWidth();
  const [active, setActive] = useState<number | null>(null);
  const clipId = useId().replace(/:/g, "");

  const width = measured > 0 ? measured : FALLBACK_WIDTH;
  const plotWidth = Math.max(width - PAD.left - PAD.right, 1);
  const plotRight = PAD.left + plotWidth;
  const layouts = layoutPanes(panes, series, height);
  const plotTop = layouts[0]?.top ?? PAD.top;
  const plotBottom = height - PAD.bottom;
  const count = Math.max(categories.length, 1);
  const band = plotWidth / count;
  const last = categories.length - 1;

  const x = (index: number): number => PAD.left + (index + 0.5) * band;
  const labelStep = Math.max(1, Math.ceil(LABEL_SLOT / band));
  const showDots = band >= DOT_MIN_BAND;
  const barsByPane = (pane: number): ChartSeries[] =>
    series.filter((item) => item.type === "bar" && paneOf(item) === pane);
  const lines = series.filter((item) => item.type === "line");

  const onMove = (event: PointerEvent<SVGRectElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - box.left) / band);
    setActive(index >= 0 && index <= last ? index : null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const moves: Record<string, () => number | null> = {
      ArrowLeft: () => (active === null ? last : Math.max(0, active - 1)),
      ArrowRight: () => (active === null ? last : Math.min(last, active + 1)),
      Home: () => 0,
      End: () => last,
      Escape: () => null,
    };
    const move = moves[event.key];
    if (move === undefined || last < 0) return;
    event.preventDefault();
    setActive(move());
  };

  const activeCategory = active === null ? undefined : categories[active];
  const flip = active !== null && x(active) > width / 2;
  const tooltipRows: TooltipRow[] =
    active === null
      ? []
      : series.map((item) => {
          const value = item.values[active];
          const negative = value !== null && value !== undefined && value < 0 && item.negativeColor !== undefined;
          return {
            key: item.key,
            label: item.label,
            color: negative ? (item.negativeColor as string) : item.color,
            kind: item.type,
            value: formatted(item, active, pendingText),
          };
        });
  if (active !== null && extraTooltipRows) tooltipRows.push(...extraTooltipRows(active));

  return (
    <div
      ref={ref}
      role="group"
      aria-label={ariaLabel}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => {
        setActive(null);
      }}
      className="relative w-full rounded-control"
      style={{ height }}
    >
      <svg role="img" aria-label={ariaLabel} width={width} height={height} className="block overflow-visible">
        {shades.map((shade) => (
          <rect
            key={`${String(shade.from)}-${String(shade.to)}`}
            data-testid="chart-shade"
            x={PAD.left + shade.from * band}
            y={plotTop}
            width={(shade.to - shade.from + 1) * band}
            height={plotBottom - plotTop}
            rx={8}
            fill="var(--surface-muted)"
          />
        ))}
        {layouts.map((pane, paneIndex) => (
          <g key={`axis-${String(paneIndex)}`}>
            {pane.config.label === undefined ? null : (
              <text x={0} y={pane.top - 11} fontSize={12} fontWeight={600} fill="var(--foreground)">
                {pane.config.label}
                {pane.block === null || pane.config.blocks === undefined ? null : (
                  <tspan dx={8} fontWeight={400} fill="var(--foreground-muted)">
                    {pane.config.blocks(pane.config.format(pane.block))}
                  </tspan>
                )}
                {(pane.config.references ?? []).map((reference) => (
                  <tspan key={reference.label} dx={8} fontWeight={400} fill="var(--foreground-muted)">
                    {`${reference.label} ${pane.config.format(reference.value)}`}
                  </tspan>
                ))}
              </text>
            )}
            {pane.domain.ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  x2={plotRight}
                  y1={pane.y(tick)}
                  y2={pane.y(tick)}
                  stroke={tick === 0 ? "var(--border-strong)" : "var(--border)"}
                />
                <text x={PAD.left - 8} y={pane.y(tick)} textAnchor="end" dominantBaseline="middle" {...TICK}>
                  {pane.config.format(tick)}
                </text>
              </g>
            ))}
          </g>
        ))}
        {categories.map((category, index) =>
          index % labelStep === 0 ? (
            <text key={category + String(index)} x={x(index)} y={height - 6} textAnchor="middle" {...TICK}>
              {category}
            </text>
          ) : null,
        )}
        {layouts.map((pane, paneIndex) => {
          const bars = barsByPane(paneIndex);
          const barWidth = Math.min(band * 0.62, MAX_BAR_WIDTH) / Math.max(bars.length, 1);
          const zero = pane.y(Math.min(Math.max(0, pane.domain.min), pane.domain.max));
          return bars.map((item, seriesIndex) => (
            <g key={item.key}>
              {item.values.map((value, index) => {
                if (value === null) return null;
                const offset = (seriesIndex - (bars.length - 1) / 2) * barWidth;
                const negative = value < 0 && item.negativeColor !== undefined;
                const left = x(index) + offset - barWidth / 2;
                const d =
                  pane.block === null
                    ? barPath(left, barWidth, pane.y(value), zero, BAR_RADIUS)
                    : blocksPath(left, barWidth, value, pane.block, pane.y);
                return (
                  <path
                    key={categories[index] ?? index}
                    data-testid={`bar-${item.key}`}
                    d={d}
                    fill={negative ? item.negativeColor : item.color}
                    opacity={active === null || active === index ? 1 : 0.45}
                    className="motion-safe:transition-opacity"
                  />
                );
              })}
            </g>
          ));
        })}
        {layouts.map((pane, paneIndex) =>
          (pane.config.references ?? []).map((reference) => {
            const y = pane.y(reference.value);
            return (
              <line
                key={`ref-${String(paneIndex)}-${reference.label}`}
                x1={PAD.left}
                x2={plotRight}
                y1={y}
                y2={y}
                stroke="var(--foreground-muted)"
                strokeDasharray="6 4"
                strokeWidth={1.5}
              />
            );
          }),
        )}
        {shadeLabel === undefined
          ? null
          : shades
              .filter((shade) => (shade.to - shade.from + 1) * band >= SHADE_LABEL_WIDTH)
              .map((shade) => (
                <text
                  key={`shade-label-${String(shade.from)}`}
                  x={PAD.left + ((shade.from + shade.to + 1) / 2) * band}
                  y={plotTop + (layouts[0]?.height ?? 0) / 2}
                  textAnchor="middle"
                  {...TICK}
                >
                  {shadeLabel}
                </text>
              ))}
        {active === null ? null : (
          <line x1={x(active)} x2={x(active)} y1={plotTop} y2={plotBottom} stroke="var(--foreground-subtle)" />
        )}
        <defs>
          {layouts.map((pane, paneIndex) => (
            <clipPath key={`clip-${String(paneIndex)}`} id={`${clipId}-${String(paneIndex)}`}>
              <rect x={PAD.left - 2} y={pane.top} width={plotWidth + 4} height={pane.height} />
            </clipPath>
          ))}
        </defs>
        {lines.map((item) => {
          const pane = layouts[paneOf(item)];
          if (pane === undefined) return null;
          const runs = runsOf(item.values, x, pane.y);
          const d = runs.map(smoothPath).join("");
          const base = pane.y(pane.domain.min);
          return (
            <g key={item.key} clipPath={`url(#${clipId}-${String(paneOf(item))})`}>
              {item.area
                ? runs.map((run) => (
                    <path
                      key={`area-${String(run[0]?.x)}`}
                      d={areaPath(run, base)}
                      fill={item.color}
                      fillOpacity={0.08}
                    />
                  ))
                : null}
              <path d={d} fill="none" stroke="var(--surface)" strokeWidth={6} strokeLinejoin="round" />
              <path
                data-testid={`line-${item.key}`}
                d={d}
                fill="none"
                stroke={item.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {gapsOf(item.values, x, pane.y).map((gap) => (
                <path
                  key={`gap-${String(gap.x1)}`}
                  data-testid={`gap-${item.key}`}
                  d={`M${String(gap.x1)},${String(gap.y1)}L${String(gap.x2)},${String(gap.y2)}`}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={1.5}
                  strokeDasharray="3 3"
                  strokeOpacity={0.6}
                />
              ))}
            </g>
          );
        })}
        {lines.map((item) => {
          const pane = layouts[paneOf(item)];
          if (pane === undefined) return null;
          // Two lines of one pane noted on the same day: the higher value goes above, the other below.
          const aboveRival = (index: number, value: number): boolean | null => {
            for (const other of lines) {
              if (other === item || !other.annotate || paneOf(other) !== paneOf(item)) continue;
              const rival = other.values[index];
              if (rival === null || rival === undefined) continue;
              if (!annotationsOf(other.values).some((note) => note.index === index)) continue;
              return value === rival ? lines.indexOf(item) < lines.indexOf(other) : value > rival;
            }
            return null;
          };
          const notes = item.annotate ? annotationsOf(item.values) : [];
          const noted = new Set(notes.map((note) => note.index));
          return (
            <g key={`dots-${item.key}`}>
              {item.values.map((value, index) => {
                if (value === null) return null;
                const isolated = (item.values[index - 1] ?? null) === null && (item.values[index + 1] ?? null) === null;
                const focused = active === index;
                if (!focused && !noted.has(index) && !showDots && !isolated) return null;
                let radius = 3;
                if (noted.has(index)) radius = 4.5;
                if (focused) radius = 5.5;
                return (
                  <circle
                    key={categories[index] ?? index}
                    data-testid={`dot-${item.key}`}
                    cx={x(index)}
                    cy={pane.y(value)}
                    r={radius}
                    fill={item.color}
                    stroke="var(--surface)"
                    strokeWidth={2}
                  />
                );
              })}
              {notes.map((note) => {
                const value = item.values[note.index];
                if (value === null || value === undefined) return null;
                const cx = x(note.index);
                const cy = pane.y(value);
                const roomAbove = cy - 12 >= pane.top - 4;
                const roomBelow = cy + 18 <= pane.top + pane.height - 2;
                // Two lines of one pane noted at the same day: the higher value goes above, the other below.
                const rivalAbove = aboveRival(note.index, value);
                const placement = rivalAbove === null ? note.placement : rivalAbove ? "above" : "below";
                const below = placement === "below" ? roomBelow || !roomAbove : !roomAbove;
                // A label that sits close before the next one on the same side stretches left, away from it.
                const next = notes.find((other) => other.index > note.index);
                const crowded = next !== undefined && next.placement === note.placement && x(next.index) - cx < 56;
                const anchor = crowded ? "end" : anchorFor(cx, PAD.left, plotRight);
                return (
                  <text
                    key={`note-${String(note.index)}`}
                    data-testid={`note-${item.key}`}
                    x={cx}
                    y={below ? cy + 18 : cy - 11}
                    textAnchor={anchor}
                    {...VALUE_TEXT}
                  >
                    {item.format(value)}
                  </text>
                );
              })}
            </g>
          );
        })}
        <rect
          data-testid="chart-hit"
          x={PAD.left}
          y={plotTop}
          width={plotWidth}
          height={plotBottom - plotTop}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => {
            setActive(null);
          }}
        />
      </svg>
      {active !== null && activeCategory !== undefined ? (
        <ChartTooltip category={activeCategory} rows={tooltipRows} left={x(active)} top={plotTop} flip={flip} />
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
              {series.map((item) => (
                <td key={item.key}>{formatted(item, index, pendingText)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
