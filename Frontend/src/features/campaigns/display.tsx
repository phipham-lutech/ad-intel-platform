import { useTranslation } from "react-i18next";

import { metricValue, toGateResults } from "../../app/adapters";
import { formatInteger, formatPercent, formatUsd } from "../../components/format";
import { PendingValue } from "../../components/PendingValue";

import type { Schemas } from "../../api/client";
import type { GateResult } from "../../components/GateChecklist";

const PLATFORM_COLORS: Record<string, string> = {
  meta: "var(--platform-meta)",
  google: "var(--platform-google)",
  tiktok: "var(--platform-tiktok)",
};

export const platformColor = (platform: string): string => PLATFORM_COLORS[platform] ?? "var(--foreground-subtle)";

export const usdMetric = (metric: Schemas["Metric"], fractionDigits = 2): string | null => {
  const value = metricValue(metric);
  return value === null ? null : formatUsd(value, fractionDigits);
};

export const percentMetric = (metric: Schemas["Metric"]): string | null => {
  const value = metricValue(metric);
  return value === null ? null : formatPercent(value);
};

interface MetricCellProps {
  metric: Schemas["Metric"];
  format: (value: string) => string;
  reason?: string | undefined;
}

export function MetricCell({ metric, format, reason }: MetricCellProps) {
  return <PendingValue value={metricValue(metric)} format={(value) => format(String(value))} reason={reason} />;
}

export const usePlatformName = (): ((platform: string) => string) => {
  const { t, i18n } = useTranslation("components");
  return (platform) => (i18n.exists(`components:filters.${platform}`) ? t(`filters.${platform}`) : platform);
};

export const useOsName = (): ((os: Schemas["Os"]) => string) => {
  const { t } = useTranslation("components");
  return (os) => t(`filters.${os}`);
};

export function PlatformTag({ platform }: { platform: string }) {
  const nameOf = usePlatformName();
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full"
        style={{ background: platformColor(platform) }}
      />
      {nameOf(platform)}
    </span>
  );
}

const GATE_FORMATTERS: Partial<Record<GateResult["key"], (value: string) => string>> = {
  spend: (value) => formatUsd(value),
  installs: (value) => formatInteger(value),
};

export const toDisplayGates = (gates: readonly Schemas["GateResult"][]): GateResult[] =>
  toGateResults(gates).map((gate) => {
    const format = GATE_FORMATTERS[gate.key];
    if (format === undefined) return gate;
    return {
      ...gate,
      ...(gate.actual === undefined ? {} : { actual: format(gate.actual) }),
      ...(gate.threshold === undefined ? {} : { threshold: format(gate.threshold) }),
    };
  });
