import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { Tooltip } from "../../../components/Tooltip";
import { MetricCell } from "../display";

import { numberOf, percent, STREAMS, tightUsd, usd } from "./figures";

import type { Schemas } from "../../../api/client";
import type { DailyFigures, RevenueSplit } from "../api";
import type { ReactNode } from "react";

const METER_MAX = 1.5;

const TINTS = {
  sky: "from-tint-sky",
  mint: "from-tint-mint",
  sun: "from-tint-sun",
  lilac: "from-tint-lilac",
  pink: "from-tint-pink",
} as const;

function Heading({ label, tip }: { label: string; tip?: string | undefined }) {
  return (
    <p className="flex items-center gap-1 text-table text-foreground-muted">
      {label}
      {tip ? (
        <Tooltip content={tip}>
          <span tabIndex={0} role="img" aria-label={tip} className="text-foreground-subtle">
            <Info aria-hidden="true" className="size-3" />
          </span>
        </Tooltip>
      ) : null}
    </p>
  );
}

function Streams({
  split,
  format,
  narrowFormat,
  reason,
}: {
  split: RevenueSplit;
  format: (value: string) => string;
  narrowFormat?: ((value: string) => string) | undefined;
  reason: string;
}) {
  const { t } = useTranslation("campaigns");
  return (
    <dl className="mt-2 grid grid-cols-3 gap-x-1 border-t border-foreground/10 pt-2 @3xl:gap-x-2">
      {STREAMS.map((stream) => (
        <div key={stream} className="min-w-0">
          <dt className="text-caption text-foreground-muted">{t(`drawer.kpi.${stream}`)}</dt>
          <dd className="num truncate !text-left text-caption @3xl:text-table">
            {narrowFormat === undefined ? (
              <MetricCell metric={split[stream]} format={format} reason={reason} />
            ) : (
              <>
                <span className="hidden @5xl:inline">
                  <MetricCell metric={split[stream]} format={format} reason={reason} />
                </span>
                <span className="@5xl:hidden">
                  <MetricCell metric={split[stream]} format={narrowFormat} reason={reason} />
                </span>
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Spacer() {
  return <div aria-hidden="true" className="mt-1.5 h-1.5" />;
}

function BreakEvenMeter({ metric }: { metric: Schemas["Metric"] }) {
  const { t } = useTranslation("campaigns");
  const value = numberOf(metric);
  if (value === null) return <Spacer />;
  const width = Math.min(Math.max(value, 0), METER_MAX) / METER_MAX;
  return (
    <div className="mt-1.5" title={t("drawer.kpi.breakEven")}>
      <div aria-hidden="true" className="relative h-1.5 rounded-full bg-mark-off">
        <span
          className={cn("absolute inset-y-0 left-0 rounded-full", value >= 1 ? "bg-success" : "bg-primary")}
          style={{ width: `${String(width * 100)}%` }}
        />
        <span
          className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground"
          style={{ left: `${String((1 / METER_MAX) * 100)}%` }}
        />
      </div>
    </div>
  );
}

interface CellProps {
  id: string;
  label: string;
  tip?: string | undefined;
  value: ReactNode;
  children?: ReactNode;
  tint: keyof typeof TINTS;
  className?: string | undefined;
}

function Cell({ id, label, tip, value, children, tint, className }: CellProps) {
  return (
    <div
      data-testid={`kpi-${id}`}
      className={cn(
        "min-w-0 rounded-panel border border-border bg-linear-160 to-surface to-70% px-4 py-4",
        TINTS[tint],
        className,
      )}
    >
      <Heading label={label} tip={tip} />
      <p className="num mt-1 !text-left text-kpi">{value}</p>
      {children}
    </div>
  );
}

export function PrimaryKpis({ figures, days }: { figures: DailyFigures; days: number }) {
  const { t } = useTranslation("campaigns");
  const reason = t("drawer.kpi.pendingRevenue");
  const compact = (value: string): string => tightUsd(Number(value));
  const revenue = (metric: Schemas["Metric"]) => <MetricCell metric={metric} format={usd} reason={reason} />;
  const roas = (metric: Schemas["Metric"]) => <MetricCell metric={metric} format={percent} reason={reason} />;
  return (
    <section
      aria-label={t("drawer.kpi.group")}
      className="grid grid-cols-2 gap-3 @3xl:grid-cols-[minmax(0,0.8fr)_repeat(4,minmax(0,1fr))]"
    >
      <Cell
        id="spend"
        label={t("drawer.kpi.spend")}
        value={usd(figures.spend)}
        tint="sky"
        className="col-span-2 @3xl:col-span-1"
      >
        <p className="mt-2 text-label font-normal text-foreground-muted">
          {t("drawer.kpi.spendDays", { count: days })}
        </p>
      </Cell>
      <Cell
        id="revenue-d0"
        label={t("drawer.kpi.revenueD0")}
        tip={t("drawer.kpi.d0Tip")}
        value={revenue(figures.revenue_d0.counted)}
        tint="mint"
      >
        <Spacer />
        <Streams split={figures.revenue_d0} format={usd} narrowFormat={compact} reason={reason} />
      </Cell>
      <Cell id="roas-d0" label={t("drawer.kpi.roasD0")} value={roas(figures.roas_d0.counted)} tint="sun">
        <BreakEvenMeter metric={figures.roas_d0.counted} />
        <Streams split={figures.roas_d0} format={percent} reason={reason} />
      </Cell>
      <Cell
        id="revenue-dn"
        label={t("drawer.kpi.revenueDn")}
        tip={t("drawer.kpi.dnTip")}
        value={revenue(figures.revenue_dn.counted)}
        tint="lilac"
      >
        <Spacer />
        <Streams split={figures.revenue_dn} format={usd} narrowFormat={compact} reason={reason} />
      </Cell>
      <Cell id="roas-dn" label={t("drawer.kpi.roasDn")} value={roas(figures.roas_dn.counted)} tint="pink">
        <BreakEvenMeter metric={figures.roas_dn.counted} />
        <Streams split={figures.roas_dn} format={percent} reason={reason} />
      </Cell>
    </section>
  );
}
