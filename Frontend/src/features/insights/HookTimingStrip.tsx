import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { decimal } from "../attribute-intel/model";

import type { HookSpread, WinningPattern } from "../attribute-intel/model";

const MIN_AXIS_SECONDS = 8;

interface Interval {
  low: number;
  median: number;
  high: number;
}

const intervalOf = (spread: HookSpread): Interval | null => {
  const low = decimal(spread.p25);
  const median = decimal(spread.median);
  const high = decimal(spread.p75);
  if (spread.creatives === 0 || low === null || median === null || high === null) return null;
  return { low, median, high };
};

const seconds = (value: number): string => value.toFixed(1);
const rangeText = (interval: Interval): string => `${seconds(interval.low)}–${seconds(interval.high)}s`;

function IntervalRow({
  label,
  interval,
  max,
  tone,
}: {
  label: string;
  interval: Interval;
  max: number;
  tone: "top" | "all";
}) {
  const { t } = useTranslation("insights");
  const at = (value: number): string => `${String(Math.min(100, (value / max) * 100))}%`;
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3">
      <span className="text-label text-foreground-muted">{label}</span>
      <div
        role="img"
        aria-label={t("pattern.hook.interval", {
          group: label,
          median: seconds(interval.median),
          low: seconds(interval.low),
          high: seconds(interval.high),
        })}
        className="relative h-4"
      >
        <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
        <span
          className={cn(
            "absolute top-1/2 h-2 -translate-y-1/2 rounded-full",
            tone === "top" ? "bg-[var(--chart-series-1)]/35" : "bg-foreground-subtle/30",
          )}
          style={{ left: at(interval.low), width: `calc(${at(interval.high)} - ${at(interval.low)})` }}
        />
        <span
          className={cn(
            "absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface",
            tone === "top" ? "bg-[var(--chart-series-1)]" : "bg-foreground-muted",
          )}
          style={{ left: at(interval.median) }}
        />
      </div>
    </div>
  );
}

export function HookTimingStrip({ timing }: { timing: WinningPattern["hook_timing"] }) {
  const { t } = useTranslation("insights");
  const top = intervalOf(timing.top);
  const all = intervalOf(timing.all);

  if (top === null || all === null) {
    return <p className="text-label font-normal text-foreground-muted">{t("pattern.hook.none")}</p>;
  }
  const max = Math.max(MIN_AXIS_SECONDS, Math.ceil(Math.max(top.high, all.high)));
  const ticks = Array.from({ length: max + 1 }, (_, index) => index).filter((tick) => tick % 2 === 0);

  return (
    <div className="flex max-w-3xl flex-col gap-2 pr-3">
      <p className="num !text-left text-label">
        {t("pattern.hook.summary", {
          topMedian: seconds(top.median),
          topRange: rangeText(top),
          allMedian: seconds(all.median),
          allRange: rangeText(all),
        })}
      </p>
      <IntervalRow label={t("pattern.hook.top")} interval={top} max={max} tone="top" />
      <IntervalRow label={t("pattern.hook.all")} interval={all} max={max} tone="all" />
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3" aria-label={t("pattern.hook.axis", { max })}>
        <span />
        <div className="relative h-4 text-caption text-foreground-subtle">
          {ticks.map((tick) => (
            <span
              key={tick}
              className="num absolute -translate-x-1/2"
              style={{ left: `${String((tick / max) * 100)}%` }}
            >
              {`${String(tick)}s`}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
