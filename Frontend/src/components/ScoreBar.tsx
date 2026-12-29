import { useTranslation } from "react-i18next";

import { cn } from "./cn";
import { PendingValue } from "./PendingValue";

interface ScoreBarProps {
  score: number | null | undefined;
  pendingReason?: string | undefined;
  label?: string | undefined;
  className?: string | undefined;
}

const STEP_HEIGHTS = ["h-1.5", "h-[9px]", "h-3", "h-[15px]", "h-[18px]"] as const;
const STEP_SIZE = 100 / STEP_HEIGHTS.length;

const clampScore = (score: number): number => Math.min(100, Math.max(0, score));

export function ScoreBar({ score, pendingReason, label, className }: ScoreBarProps) {
  const { t } = useTranslation("components");
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return <PendingValue value={null} reason={pendingReason ?? t("score.pendingReason")} className={className} />;
  }
  const value = clampScore(score);
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span className="num inline-block min-w-[3ch] text-right text-table font-semibold">{Math.round(value)}</span>
      <span
        role="meter"
        aria-label={label ?? t("score.label")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="inline-flex h-[18px] items-end gap-[3px]"
      >
        {STEP_HEIGHTS.map((height, index) => {
          const on = value > index * STEP_SIZE;
          return (
            <span
              key={height}
              data-step={on ? "on" : "off"}
              className={cn("w-[5px] rounded-[1.5px]", height, on ? "bg-primary" : "bg-mark-off")}
            />
          );
        })}
      </span>
    </span>
  );
}
