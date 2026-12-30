import { ArrowDown, ArrowUp, Info, Minus, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { PendingValue } from "./PendingValue";
import { Skeleton } from "./Skeleton";
import { Tooltip } from "./Tooltip";

import type { CSSProperties } from "react";

export interface KpiDelta {
  text: string;
  direction: "up" | "down" | "flat";
  better: "higher" | "lower";
}

export interface KpiItem {
  key: string;
  label: string;
  value: string | null | undefined;
  tip?: string | undefined;
  pendingReason?: string | undefined;
  // The value is known but some inputs are not in yet: it shows with a marker that explains what is missing.
  partialReason?: string | undefined;
  delta?: KpiDelta | undefined;
}

interface KpiStripProps {
  items: readonly KpiItem[];
  ariaLabel: string;
  comparisonLabel?: string | undefined;
  loading?: boolean | undefined;
  className?: string | undefined;
}

type DeltaTone = "good" | "bad" | "neutral";

const toneOf = (delta: KpiDelta): DeltaTone => {
  if (delta.direction === "flat") return "neutral";
  const improved = delta.direction === "up" ? delta.better === "higher" : delta.better === "lower";
  return improved ? "good" : "bad";
};

const TONE_STYLES: Record<DeltaTone, string> = {
  good: "text-success",
  bad: "text-destructive",
  neutral: "text-foreground-muted",
};

const DELTA_ICON = { up: ArrowUp, down: ArrowDown, flat: Minus } as const;

function KpiDeltaLine({
  id,
  delta,
  comparisonLabel,
}: {
  id: string;
  delta: KpiDelta;
  comparisonLabel?: string | undefined;
}) {
  const { t } = useTranslation("components");
  const Icon = DELTA_ICON[delta.direction];
  return (
    <p className="num mt-0.5 flex items-center gap-1 text-caption font-normal text-foreground-muted">
      <span
        data-testid={`kpi-delta-${id}`}
        className={cn("inline-flex items-center gap-0.5", TONE_STYLES[toneOf(delta)])}
      >
        <Icon aria-hidden="true" className="size-3" />
        <span className="sr-only">{t(`kpi.${delta.direction}`)}</span>
        {delta.text}
      </span>
      {comparisonLabel ? <span>{comparisonLabel}</span> : null}
    </p>
  );
}

function PartialMark({ reason }: { reason: string }) {
  const { t } = useTranslation("components");
  return (
    <Tooltip content={reason}>
      <span
        tabIndex={0}
        className="mt-1 flex w-fit cursor-help items-center gap-1 text-caption font-medium text-warning"
      >
        <TriangleAlert aria-hidden="true" className="size-3" />
        {t("kpi.partial")}
      </span>
    </Tooltip>
  );
}

export function KpiStrip({ items, ariaLabel, comparisonLabel, loading = false, className }: KpiStripProps) {
  const style = { "--kpi-count": items.length } as CSSProperties;
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      className={cn("overflow-hidden rounded-panel border border-border bg-surface", className)}
    >
      <ul
        style={style}
        className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-[repeat(var(--kpi-count),minmax(0,1fr))]"
      >
        {items.map((item) => (
          <li
            key={item.key}
            data-testid={`kpi-${item.key}`}
            className="min-w-0 px-4 py-3.5 shadow-[1px_0_0_0_var(--border),0_1px_0_0_var(--border)]"
          >
            <p className="flex items-center gap-1 text-label text-foreground-muted">
              {item.label}
              {item.tip ? (
                <Tooltip content={item.tip}>
                  <span tabIndex={0} aria-label={item.tip} role="img" className="text-foreground-subtle">
                    <Info aria-hidden="true" className="size-3" />
                  </span>
                </Tooltip>
              ) : null}
            </p>
            {loading ? (
              <>
                <Skeleton className="mt-2 h-6 w-24" />
                <Skeleton className="mt-2 h-3 w-16" />
              </>
            ) : (
              <>
                <p className="num mt-1 text-left text-kpi">
                  {item.value === null || item.value === undefined ? (
                    <PendingValue value={null} reason={item.pendingReason} />
                  ) : (
                    item.value
                  )}
                </p>
                {item.value != null && item.partialReason ? <PartialMark reason={item.partialReason} /> : null}
                {item.delta ? (
                  <KpiDeltaLine id={item.key} delta={item.delta} comparisonLabel={comparisonLabel} />
                ) : null}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
