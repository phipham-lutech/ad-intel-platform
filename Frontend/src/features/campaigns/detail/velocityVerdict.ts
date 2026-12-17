import { metricState } from "../metricState";

import type { Schemas } from "../../../api/client";

export type VelocityVerdict = "accelerating" | "slowing" | "declining" | "easing" | "volatile" | "steady";
export type ReadingTone = "good" | "watch" | "bad" | "neutral";

export const FLAT_PER_DAY = 0.01;
export const SWING_PER_DAY = 0.03;
export const RECENT_DAYS = 3;
export const FATIGUE_STREAK = 3;
const MIN_DAYS = 3;

export const VERDICT_TONE: Record<VelocityVerdict, ReadingTone> = {
  accelerating: "good",
  slowing: "watch",
  declining: "bad",
  easing: "watch",
  volatile: "watch",
  steady: "neutral",
};

export interface VelocityDay {
  date: string;
  roas: number | null;
  velocity: number;
  acceleration: number | null;
}

export interface VelocityReading {
  verdict: VelocityVerdict;
  tone: ReadingTone;
  days: number;
  upDays: number;
  downDays: number;
  netChange: number;
  momentum: number;
  swing: number;
  latest: VelocityDay;
  previousDate: string | null;
  fallingStreak: number;
}

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;

const roasOf = (metric: Schemas["Metric"]): number | null => {
  const state = metricState(metric);
  return state.kind === "value" ? Number(state.value) : null;
};

const spreadOf = (values: readonly number[]): number => {
  const average = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
};

const verdictOf = (momentum: number, acceleration: number, spread: number): VelocityVerdict => {
  if (spread > SWING_PER_DAY && spread > Math.abs(momentum)) return "volatile";
  if (momentum > FLAT_PER_DAY) return acceleration >= 0 ? "accelerating" : "slowing";
  if (momentum < -FLAT_PER_DAY) return acceleration <= 0 ? "declining" : "easing";
  return "steady";
};

const trailingNegative = (days: readonly VelocityDay[]): number => {
  let streak = 0;
  for (let index = days.length - 1; index >= 0; index -= 1) {
    const acceleration = days[index]?.acceleration ?? null;
    if (acceleration === null || acceleration >= 0) break;
    streak += 1;
  }
  return streak;
};

export const readVelocity = (points: readonly Schemas["VelocityPoint"][]): VelocityReading | null => {
  const ordered = points
    .filter((point) => point.metric === "roas_d7")
    .sort((left, right) => left.date.localeCompare(right.date));
  const days: VelocityDay[] = ordered.flatMap((point) =>
    point.velocity === null
      ? []
      : [
          {
            date: point.date,
            roas: roasOf(point.value),
            velocity: Number(point.velocity),
            acceleration: point.acceleration === null ? null : Number(point.acceleration),
          },
        ],
  );
  const latest = days[days.length - 1];
  if (latest === undefined || days.length < MIN_DAYS) return null;

  const velocities = days.map((day) => day.velocity);
  const momentum = mean(velocities.slice(-RECENT_DAYS));
  const swing = mean(velocities.map(Math.abs));
  const verdict = verdictOf(momentum, latest.acceleration ?? 0, spreadOf(velocities));
  const latestIndex = ordered.findIndex((point) => point.date === latest.date);
  return {
    verdict,
    tone: VERDICT_TONE[verdict],
    days: days.length,
    upDays: velocities.filter((value) => value > 0).length,
    downDays: velocities.filter((value) => value < 0).length,
    netChange: velocities.reduce((total, value) => total + value, 0),
    momentum,
    swing,
    latest,
    previousDate: ordered[latestIndex - 1]?.date ?? null,
    fallingStreak: trailingNegative(days),
  };
};
