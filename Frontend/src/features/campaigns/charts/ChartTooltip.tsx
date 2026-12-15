export interface TooltipRow {
  key: string;
  label: string;
  color: string;
  kind: "bar" | "line";
  value: string;
}

interface ChartTooltipProps {
  category: string;
  rows: readonly TooltipRow[];
  left: number;
  top: number;
  flip: boolean;
}

export function ChartTooltip({ category, rows, left, top, flip }: ChartTooltipProps) {
  return (
    <div
      role="presentation"
      data-testid="chart-tooltip"
      className="num pointer-events-none absolute z-10 min-w-40 rounded-control bg-foreground px-3 py-2 text-caption text-white shadow-menu"
      style={{ top, left, transform: `translateX(${flip ? "calc(-100% - 12px)" : "12px"})` }}
    >
      <p className="mb-1 text-white/70">{category}</p>
      {rows.map((row) => (
        <p key={row.key} className="flex items-center gap-2 py-0.5">
          <span
            aria-hidden="true"
            className={row.kind === "line" ? "h-0.5 w-3 rounded-full" : "size-2.5 rounded-[2px]"}
            style={{ background: row.color }}
          />
          <span className="text-white/75">{row.label}</span>
          <span className="ml-auto pl-4 font-semibold text-white">{row.value}</span>
        </p>
      ))}
    </div>
  );
}
