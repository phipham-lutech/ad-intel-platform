export interface TooltipRow {
  key: string;
  label: string;
  color: string;
  kind: "bar" | "line" | "heading" | "text";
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
      {rows.map((row) =>
        row.kind === "heading" ? (
          <p key={row.key} className="mt-1.5 border-t border-white/15 pt-1.5 text-white/70">
            {row.label}
          </p>
        ) : (
          <TooltipLine key={row.key} row={row} />
        ),
      )}
    </div>
  );
}

function TooltipLine({ row }: { row: TooltipRow }) {
  const swatch = row.kind === "line" ? "h-0.5 w-3 rounded-full" : "size-2.5 rounded-[2px]";
  return (
    <p className="flex items-center gap-2 py-0.5">
      <span
        aria-hidden="true"
        className={row.kind === "text" ? "w-2.5" : swatch}
        style={row.kind === "text" ? undefined : { background: row.color }}
      />
      <span className="text-white/75">{row.label}</span>
      <span className="ml-auto pl-4 font-semibold text-white">{row.value}</span>
    </p>
  );
}
