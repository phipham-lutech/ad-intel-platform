import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { PendingValue } from "./PendingValue";

interface ScoreBarProps {
  score: number | null | undefined;
  pendingReason?: string | undefined;
  label?: string | undefined;
  fillClassName?: string | undefined;
  className?: string | undefined;
}

const clampScore = (score: number): number => Math.min(100, Math.max(0, score));

export function ScoreBar({ score, pendingReason, label, fillClassName, className }: ScoreBarProps) {
  const { t } = useTranslation("components");
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return <PendingValue value={null} reason={pendingReason ?? t("score.pendingReason")} className={className} />;
  }
  const value = clampScore(score);
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="num inline-block min-w-[3ch] text-right text-table">{Math.round(value)}</span>
      <span
        role="meter"
        aria-label={label ?? t("score.label")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="block h-1 w-12 overflow-hidden rounded-full bg-surface-muted"
      >
        <span
          data-testid="score-fill"
          className={cn("block h-full", fillClassName ?? "bg-primary")}
          style={{ width: `${String(value)}%` }}
        />
      </span>
    </span>
  );
}
