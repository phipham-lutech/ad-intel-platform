import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";
import { Panel } from "./Panel";
import { Skeleton } from "./Skeleton";

import type { ReactNode } from "react";

export interface LegendItem {
  label: string;
  color: string;
  shape?: "bar" | "line" | undefined;
  negativeColor?: string | undefined;
  dashed?: boolean | undefined;
}

export type PanelStatus = "ready" | "loading" | "empty" | "error";

interface ChartPanelProps {
  title: string;
  headingLevel?: 2 | 3 | 4 | undefined;
  legend?: readonly LegendItem[] | undefined;
  actions?: ReactNode | undefined;
  status?: PanelStatus | undefined;
  onRetry?: (() => void) | undefined;
  height?: number | undefined;
  children: ReactNode;
  className?: string | undefined;
}

const swatchFill = (item: LegendItem): string =>
  item.negativeColor === undefined
    ? item.color
    : `linear-gradient(135deg, ${item.color} 50%, ${item.negativeColor} 50%)`;

function Legend({ items }: { items: readonly LegendItem[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-caption text-foreground-muted">
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            data-shape={item.shape ?? "bar"}
            className={cn(
              item.shape === "line" ? "h-0.5 w-3.5 rounded-full" : "size-2.5 rounded-[2px]",
              item.dashed && "border border-dashed border-foreground-subtle",
            )}
            style={{ background: swatchFill(item) }}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export function ChartPanel({
  title,
  headingLevel,
  legend,
  actions,
  status = "ready",
  onRetry,
  height = 260,
  children,
  className,
}: ChartPanelProps) {
  const { t } = useTranslation("common");
  const headerActions =
    legend || actions ? (
      <>
        {legend ? <Legend items={legend} /> : null}
        {actions}
      </>
    ) : undefined;

  let body: ReactNode = children;
  if (status === "loading") {
    body = (
      <div role="status" aria-busy="true" className="flex flex-col gap-3" style={{ minHeight: height }}>
        <span className="sr-only">{t("state.loading")}</span>
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="w-full flex-1" style={{ minHeight: height - 40 }} />
      </div>
    );
  } else if (status === "empty") {
    body = (
      <div className="flex items-center justify-center" style={{ minHeight: height }}>
        <EmptyState />
      </div>
    );
  } else if (status === "error") {
    body = (
      <div className="flex items-center justify-center" style={{ minHeight: height }}>
        <ErrorState onRetry={onRetry} />
      </div>
    );
  }

  return (
    <Panel title={title} headingLevel={headingLevel} actions={headerActions} className={className}>
      {body}
    </Panel>
  );
}
