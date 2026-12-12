import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";

import { ciVerdict, formatLift, parseDecimal } from "./model";

import type { CiVerdict, LiftRow } from "./model";

interface LiftCiBarProps {
  row: Pick<LiftRow, "lift" | "ci_low" | "ci_high">;
  scaleMax: number;
  className?: string | undefined;
}

const BAR_STYLES: Record<CiVerdict, string> = {
  above: "bg-success",
  below: "bg-destructive",
  overlap: "bg-foreground-subtle",
};

const percentOf = (value: number, max: number): number => Math.min(Math.max((value / max) * 100, 0), 100);

export function LiftCiBar({ row, scaleMax, className }: LiftCiBarProps) {
  const { t } = useTranslation("insights");
  const verdict = ciVerdict(row);
  const low = percentOf(parseDecimal(row.ci_low), scaleMax);
  const high = percentOf(parseDecimal(row.ci_high), scaleMax);
  const point = percentOf(parseDecimal(row.lift), scaleMax);
  const baseline = percentOf(1, scaleMax);
  const label = t("lift.ciLabel", {
    lift: formatLift(row.lift),
    low: formatLift(row.ci_low),
    high: formatLift(row.ci_high),
    verdict: t(`lift.verdict.${verdict}`),
  });
  return (
    <span
      role="img"
      aria-label={label}
      data-verdict={verdict}
      className={cn("relative inline-block h-4 w-32 shrink-0 align-middle", className)}
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border-strong" />
      <span
        aria-hidden="true"
        className={cn("absolute top-1/2 h-1.5 -translate-y-1/2 rounded-badge opacity-35", BAR_STYLES[verdict])}
        style={{ left: `${String(low)}%`, width: `${String(Math.max(high - low, 1))}%` }}
      />
      <span
        aria-hidden="true"
        className="absolute inset-y-0 w-px bg-foreground"
        style={{ left: `${String(baseline)}%` }}
      />
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface",
          BAR_STYLES[verdict],
        )}
        style={{ left: `${String(point)}%` }}
      />
    </span>
  );
}
