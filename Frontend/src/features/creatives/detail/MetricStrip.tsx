import { useTranslation } from "react-i18next";

import { metricValue } from "../../../app/adapters";
import { cn } from "../../../components/cn";
import { formatUsd } from "../../../components/format";
import { Skeleton } from "../../../components/Skeleton";
import { fmt, MetricText } from "../display";

import type { Schemas } from "../../../api/client";
import type { DailyFigures } from "../contract";
import type { Formatter } from "../display";
import type { ReactNode } from "react";

interface StripItem {
  key: string;
  label: string;
  tag?: string | undefined;
  value: ReactNode;
}

const CELL_CLASS = "min-w-0 px-3 py-2 shadow-[1px_0_0_0_var(--border),0_1px_0_0_var(--border)]";
const TAG_CLASS = "inline-flex h-4 items-center rounded-badge bg-neutral-badge px-1 text-caption text-neutral-badge-fg";

function Strip({ items, ariaLabel }: { items: readonly StripItem[]; ariaLabel: string }) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="@container overflow-hidden rounded-panel border border-border bg-surface"
    >
      <dl className={cn("grid grid-cols-2 @lg:grid-cols-4", items.length > 8 && "@2xl:grid-cols-5")}>
        {items.map((item) => (
          <div key={item.key} data-testid={`kpi-${item.key}`} className={CELL_CLASS}>
            <dt className="flex items-center gap-1.5 text-label text-foreground-muted">
              {item.label}
              {item.tag === undefined ? null : <span className={TAG_CLASS}>{item.tag}</span>}
            </dt>
            <dd className="num mt-0.5 truncate text-left text-section">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function MetricStripSkeleton() {
  return (
    <div aria-hidden="true" className="@container overflow-hidden rounded-panel border border-border bg-surface">
      <div className="grid grid-cols-2 @lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className={CELL_CLASS}>
            <Skeleton className="h-3 w-16" />
            <Skeleton className="mt-1.5 h-5 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

const hasCohort = (figures: DailyFigures): boolean =>
  metricValue(figures.roas_d0.counted) !== null || metricValue(figures.roas_dn.counted) !== null;

interface MetricStripProps {
  figures: DailyFigures;
  kind: Schemas["MediaKind"];
  crossPlatform: boolean;
  hookByPlatform?: readonly Schemas["PlatformHookRate"][] | undefined;
}

const PENDING: Schemas["Metric"] = { pending: true, value: null };

export function MetricStrip({ figures, kind, crossPlatform, hookByPlatform = [] }: MetricStripProps) {
  const { t } = useTranslation("creatives");
  const { t: tc } = useTranslation("components");
  const platformRates = hookByPlatform.flatMap(({ platform, hook_rate }) => {
    const value = metricValue(hook_rate);
    return value === null
      ? []
      : [`${tc(`filters.${platform}`, { defaultValue: platform })} ${fmt.hookRatio(Number(value) / 100)}`];
  });
  const platformTag = t("metric.platformReported");
  const mmpReason = t("metric.pendingMmp");
  const platformReason = t("metric.pendingPlatform");
  const hookReason = kind === "video" ? t("metric.hookRateNoViews") : t("metric.hookRateImage");
  const text = (
    metric: Schemas["Metric"],
    format: Formatter,
    pendingReason = platformReason,
    notApplicableReason?: string,
  ): ReactNode => (
    <MetricText
      metric={metric}
      format={format}
      pendingReason={pendingReason}
      notApplicableReason={notApplicableReason}
      className={metric.pending || metric.value === null ? "text-table font-normal" : undefined}
    />
  );
  const items: StripItem[] = [
    { key: "spend", label: t("columns.spend"), value: formatUsd(figures.spend) },
    { key: "impressions", label: t("columns.impressions"), value: text(figures.impressions, fmt.integer) },
    { key: "ctr", label: t("columns.ctr"), value: text(figures.ctr, fmt.ratio) },
    { key: "cpm", label: t("columns.cpm"), value: text(figures.cpm, fmt.usdCents) },
    {
      key: "hookRate",
      label: t("columns.hookRate"),
      value: crossPlatform ? (
        platformRates.length === 0 ? (
          text(PENDING, fmt.hookRatio, t("detail.hookRateCrossPlatform"))
        ) : (
          <span className="text-table font-normal" title={t("detail.hookRateCrossPlatform")}>
            {platformRates.join(" · ")}
          </span>
        )
      ) : (
        text(figures.hook_rate, fmt.hookRatio, platformReason, hookReason)
      ),
    },
    {
      key: "platformInstalls",
      label: t("columns.installs"),
      tag: platformTag,
      value: text(figures.platform_installs, fmt.integer),
    },
    {
      key: "platformCpi",
      label: t("columns.cpi"),
      tag: platformTag,
      value: text(figures.platform_cpi, fmt.usdCents),
    },
    { key: "ipm", label: t("columns.ipm"), tag: t("metric.mmp"), value: text(figures.ipm, fmt.twoDecimals, mmpReason) },
  ];
  if (hasCohort(figures)) {
    items.push(
      { key: "roasD0", label: t("columns.roasD0"), value: text(figures.roas_d0.counted, fmt.roas, mmpReason) },
      { key: "roasDn", label: t("columns.roasDn"), value: text(figures.roas_dn.counted, fmt.roas, mmpReason) },
    );
  }
  return <Strip items={items} ariaLabel={t("detail.metrics")} />;
}
