import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { percent, shortDate } from "../drawer/figures";

import type { ReadingTone, VelocityReading } from "./velocityVerdict";

const TONE_STYLES: Record<ReadingTone, string> = {
  good: "bg-success-soft text-success",
  watch: "bg-warning-soft text-warning",
  bad: "bg-destructive-soft text-destructive",
  neutral: "bg-surface-muted text-foreground-muted",
};

const BREAK_EVEN = 1;

export const formatPoints = (value: number): string => {
  const scaled = Number((value * 100).toFixed(1));
  if (scaled === 0) return "0 pt";
  return `${scaled > 0 ? "+" : ""}${String(scaled)} pt`;
};

const absPoints = (value: number): string => `${String(Math.abs(Number((value * 100).toFixed(1))))} pt`;

const signTone = (value: number | null): string | false =>
  value !== null && value !== 0 && (value > 0 ? "text-success" : "text-destructive");

const direction = (value: number): "up" | "down" | "flat" => {
  if (value > 0) return "up";
  return value < 0 ? "down" : "flat";
};

interface Stat {
  key: string;
  label: string;
  value: string;
  tone: string | false;
  note: string;
}

function useStats(reading: VelocityReading): Stat[] {
  const { t } = useTranslation("campaigns");
  const { latest, previousDate } = reading;
  const { roas, velocity, acceleration } = latest;
  const roasGap = roas === null ? null : roas - BREAK_EVEN;
  let roasNote = t("detail.reading.stat.roasPending");
  if (roasGap !== null) {
    roasNote = t(roasGap >= 0 ? "detail.reading.stat.roasAbove" : "detail.reading.stat.roasBelow", {
      gap: absPoints(roasGap),
    });
  }
  return [
    {
      key: "roas",
      label: t("detail.reading.stat.roas", { date: shortDate(latest.date) }),
      value: roas === null ? "—" : percent(roas),
      tone: signTone(roasGap),
      note: roasNote,
    },
    {
      key: "velocity",
      label: t("detail.velocity"),
      value: formatPoints(velocity),
      tone: signTone(velocity),
      note: t(`detail.reading.stat.velocity.${direction(velocity)}`, {
        previous: previousDate === null ? "" : shortDate(previousDate),
      }),
    },
    {
      key: "acceleration",
      label: t("detail.acceleration"),
      value: acceleration === null ? "—" : formatPoints(acceleration),
      tone: signTone(acceleration),
      note: acceleration === null ? "" : t(`detail.reading.stat.acceleration.${direction(acceleration)}`),
    },
    {
      key: "range",
      label: t("detail.reading.stat.range", { days: reading.days }),
      value: formatPoints(reading.netChange),
      tone: signTone(reading.netChange),
      note: t("detail.reading.stat.rangeNote", {
        up: reading.upDays,
        down: reading.downDays,
        swing: absPoints(reading.swing),
      }),
    },
  ];
}

function ReadingBody({ reading }: { reading: VelocityReading }) {
  const { t } = useTranslation("campaigns");
  const stats = useStats(reading);
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-2">
          <span className={cn("rounded-badge px-1.5 py-0.5 text-caption font-semibold", TONE_STYLES[reading.tone])}>
            {t(`detail.reading.tone.${reading.tone}`)}
          </span>
          <span className="text-body font-semibold">{t(`detail.reading.verdict.${reading.verdict}`)}</span>
        </p>
        <p className="text-table text-foreground-muted">{t(`detail.reading.summary.${reading.verdict}`)}</p>
      </div>
      <dl className="grid grid-cols-2 gap-px @3xl:grid-cols-4 overflow-hidden rounded-control border border-border bg-border">
        {stats.map((stat) => (
          <div key={stat.key} className="flex min-w-0 flex-col gap-0.5 bg-surface px-3 py-2">
            <dt className="text-caption text-foreground-muted">{stat.label}</dt>
            <dd className={cn("num !text-left text-body font-semibold", stat.tone)}>{stat.value}</dd>
            <dd className="text-caption text-foreground-muted">{stat.note}</dd>
          </div>
        ))}
      </dl>
      {reading.fallingStreak >= 3 ? (
        <p className="flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2 text-table text-foreground">
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
          {t("detail.reading.fatigue", { count: reading.fallingStreak })}
        </p>
      ) : null}
      <p className="text-table text-foreground">
        <span className="font-semibold">{t("detail.reading.adviceLabel")}</span>{" "}
        {t(`detail.reading.advice.${reading.verdict}`)}
      </p>
    </>
  );
}

interface VelocityReadingViewProps {
  id: string;
  reading: VelocityReading | null;
  className?: string | undefined;
}

export function VelocityReadingView({ id, reading, className }: VelocityReadingViewProps) {
  const { t } = useTranslation("campaigns");
  return (
    <section id={id} aria-label={t("detail.reading.title")} className={cn("flex flex-col gap-3", className)}>
      {reading === null ? (
        <p className="text-table text-foreground-muted">{t("detail.reading.insufficient")}</p>
      ) : (
        <ReadingBody reading={reading} />
      )}
      <p className="text-caption text-foreground-subtle">{t("detail.reading.note")}</p>
    </section>
  );
}
