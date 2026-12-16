import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { formatInteger, formatPercent, formatUsd } from "../../components/format";
import { PendingValue } from "../../components/PendingValue";
import { Tooltip } from "../../components/Tooltip";

import type { Schemas } from "../../api/client";
import type { NumericInput } from "../../components/format";

export type Formatter = (value: NumericInput) => string;

export const fmt = {
  usd: (value: NumericInput): string => formatUsd(value),
  usdCents: (value: NumericInput): string => formatUsd(value, 2),
  integer: (value: NumericInput): string => formatInteger(value),
  ratio: (value: NumericInput): string => formatPercent(value, 2),
  hookRatio: (value: NumericInput): string => formatPercent(value, 1),
  roas: (value: NumericInput): string => formatPercent(value, 0),
  twoDecimals: (value: NumericInput): string => Number(value).toFixed(2),
} as const;

const TIME_ZONE = "Asia/Ho_Chi_Minh";

export const formatDay = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export const formatShortDay = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export const formatDateTime = (iso: string): string | null => {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(instant)
    .replace(",", "");
};

export const formatDayRange = (from: string | null, to: string | null): string | null => {
  if (from === null || to === null) return null;
  return from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`;
};

interface MetricTextProps {
  metric: Schemas["Metric"];
  format: Formatter;
  pendingReason?: string | undefined;
  notApplicableReason?: string | undefined;
  className?: string | undefined;
}

export function NotApplicable({ reason, className }: { reason?: string | undefined; className?: string | undefined }) {
  const { t } = useTranslation("creatives");
  const text = <span className={cn("text-foreground-subtle", className)}>{t("metric.notApplicable")}</span>;
  if (reason === undefined) return text;
  return (
    <Tooltip content={reason}>
      <span tabIndex={0} className={cn("cursor-help text-foreground-subtle", className)}>
        {t("metric.notApplicable")}
      </span>
    </Tooltip>
  );
}

export function MetricText({ metric, format, pendingReason, notApplicableReason, className }: MetricTextProps) {
  if (metric.pending) return <PendingValue value={null} reason={pendingReason} className={className} />;
  if (metric.value === null) return <NotApplicable reason={notApplicableReason} className={className} />;
  return <span className={className}>{format(metric.value)}</span>;
}

export const metricString = (metric: Schemas["Metric"], format: Formatter): string | null =>
  metric.pending || metric.value === null ? null : format(metric.value);
