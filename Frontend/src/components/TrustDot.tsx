import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { PendingValue } from "./PendingValue";
import { Tooltip } from "./Tooltip";

export interface TrustBreakdown {
  coverage: number;
  freshness: number;
  revisionStability: number;
}

type TrustLevel = "good" | "warn" | "low";

const DOT_STYLES: Record<TrustLevel, string> = {
  good: "bg-success",
  warn: "bg-warning",
  low: "bg-destructive",
};

interface TrustDotProps {
  value: number | null | undefined;
  breakdown?: TrustBreakdown | undefined;
  goodThreshold?: number | undefined;
  warnThreshold?: number | undefined;
  className?: string | undefined;
}

const levelOf = (value: number, good: number, warn: number): TrustLevel => {
  if (value >= good) return "good";
  if (value >= warn) return "warn";
  return "low";
};

export function TrustDot({ value, breakdown, goodThreshold = 82, warnThreshold = 70, className }: TrustDotProps) {
  const { t } = useTranslation("components");
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <PendingValue value={null} reason={t("trust.pendingReason")} className={className} />;
  }
  const level = levelOf(value, goodThreshold, warnThreshold);
  const tip = breakdown
    ? [
        `${t("trust.label")} ${String(value)}`,
        `${t("trust.coverage")} ${String(breakdown.coverage)}`,
        `${t("trust.freshness")} ${String(breakdown.freshness)}`,
        `${t("trust.revisionStability")} ${String(breakdown.revisionStability)}`,
      ].join("\n")
    : `${t("trust.label")} ${String(value)}`;
  return (
    <Tooltip content={tip}>
      <span tabIndex={0} className={cn("inline-flex items-center gap-1.5", className)}>
        <span
          data-testid="trust-dot"
          data-level={level}
          aria-hidden="true"
          className={cn("size-2 rounded-full", DOT_STYLES[level])}
        />
        <span className="num text-table">{value}</span>
        <span className="sr-only">{t(`trust.${level}`)}</span>
      </span>
    </Tooltip>
  );
}
