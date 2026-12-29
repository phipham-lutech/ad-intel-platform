import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";

import { ciVerdict, formatLift, parseDecimal } from "./model";

import type { CiVerdict, LiftRow } from "./model";

interface LiftCiBarProps {
  row: Pick<LiftRow, "lift" | "ci_low" | "ci_high">;
  scaleMax: number;
  // Writes "1x" under the baseline mark, for a bar that stands on its own outside a table.
  labelled?: boolean | undefined;
  className?: string | undefined;
}

const RANGE_STYLES: Record<CiVerdict, string> = {
  above: "bg-primary/30",
  below: "bg-destructive/30",
  overlap: "bg-foreground-subtle/40",
};

const POINT_STYLES: Record<CiVerdict, string> = {
  above: "bg-primary",
  below: "bg-destructive",
  overlap: "bg-foreground-muted",
};

const percentOf = (value: number, max: number): number => Math.min(Math.max((value / max) * 100, 0), 100);

export function LiftCiBar({ row, scaleMax, labelled = false, className }: LiftCiBarProps) {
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
      className={cn("relative inline-block h-4 w-32 shrink-0 align-middle", labelled && "mb-5 h-5", className)}
    >
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-block bg-surface-muted"
      />
      <span
        aria-hidden="true"
        className={cn("absolute top-1/2 h-2 -translate-y-1/2 rounded-block", RANGE_STYLES[verdict])}
        style={{ left: `${String(low)}%`, width: `${String(Math.max(high - low, 1))}%` }}
      />
      <span
        aria-hidden="true"
        className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground-muted"
        style={{ left: `${String(baseline)}%` }}
      />
      {labelled ? (
        <span
          aria-hidden="true"
          className="absolute top-full -translate-x-1/2 text-caption text-foreground-muted"
          style={{ left: `${String(baseline)}%` }}
        >
          {t("lift.baseline")}
        </span>
      ) : null}
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-badge border-2 border-surface",
          POINT_STYLES[verdict],
        )}
        style={{ left: `${String(point)}%` }}
      />
    </span>
  );
}
