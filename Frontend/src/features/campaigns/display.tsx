import { useTranslation } from "react-i18next";

import { toGateResults } from "../../app/adapters";
import { formatInteger, formatPercent, formatUsd } from "../../components/format";
import { PendingValue } from "../../components/PendingValue";
import { Tooltip } from "../../components/Tooltip";

import { formatMetric, metricState, NULL_TEXT } from "./metricState";

import type { Schemas } from "../../api/client";
import type { GateResult } from "../../components/GateChecklist";

const PLATFORM_COLORS: Record<string, string> = {
  meta: "var(--platform-meta)",
  google: "var(--platform-google)",
  tiktok: "var(--platform-tiktok)",
};

export const platformColor = (platform: string): string => PLATFORM_COLORS[platform] ?? "var(--foreground-subtle)";

export const usdMetric = (metric: Schemas["Metric"], fractionDigits = 2): string | null =>
  formatMetric(metric, (value) => formatUsd(value, fractionDigits));

export const percentMetric = (metric: Schemas["Metric"]): string | null =>
  formatMetric(metric, (value) => formatPercent(value));

interface MetricCellProps {
  metric: Schemas["Metric"];
  format: (value: string) => string;
  reason?: string | undefined;
}

export function NullValue() {
  const { t } = useTranslation("campaigns");
  return (
    <Tooltip content={t("table.nullTip")}>
      <span tabIndex={0} className="cursor-help text-foreground-subtle">
        {NULL_TEXT}
      </span>
    </Tooltip>
  );
}

export function MetricCell({ metric, format, reason }: MetricCellProps) {
  const state = metricState(metric);
  if (state.kind === "null") return <NullValue />;
  const value = state.kind === "value" ? state.value : null;
  return <PendingValue value={value} format={(input) => format(String(input))} reason={reason} />;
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
