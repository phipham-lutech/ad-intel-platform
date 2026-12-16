import { formatInteger, formatPercent, formatUsd } from "../../../components/format";
import { metricState } from "../metricState";

import type { Schemas } from "../../../api/client";
import type { RevenueSplit } from "../api";

export const STREAMS = ["ad", "iap", "sub"] as const;
export type Stream = (typeof STREAMS)[number];

export const STREAM_COLORS: Record<Stream, string> = {
  ad: "var(--chart-series-1)",
  iap: "var(--chart-series-2)",
  sub: "var(--chart-series-3)",
};

export const numberOf = (metric: Schemas["Metric"]): number | null => {
  const state = metricState(metric);
  return state.kind === "value" ? Number(state.value) : null;
};

export const streamAmounts = (split: RevenueSplit): number[] | null => {
  const amounts = STREAMS.map((stream) => numberOf(split[stream]));
  return amounts.every((amount) => amount !== null) ? amounts : null;
};

export const usd = (value: string | number): string => formatUsd(value);
export const usdCents = (value: string | number): string => formatUsd(value, 2);
export const percent = (value: string | number): string => formatPercent(value);
export const integer = (value: string | number): string => formatInteger(value);
export const perMille = (value: string | number): string => Number(value).toFixed(2);

export const compactUsd = (value: number): string =>
  Math.abs(value) >= 1000 ? `$${String(Math.round(value / 100) / 10)}k` : formatUsd(value);

const TIGHT_THRESHOLD = 10000;

export const tightUsd = (value: number): string =>
  Math.abs(value) >= TIGHT_THRESHOLD ? `$${String(Math.round(value / 1000))}k` : compactUsd(value);

export const shortDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

const REPORTING_TIME_ZONE = "Asia/Ho_Chi_Minh";

const partsOf = (instant: Date): Record<string, string> =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: REPORTING_TIME_ZONE,
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );

export const formatSyncStamp = (iso: string, now: Date = new Date()): string | null => {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const at = partsOf(instant);
  const today = partsOf(now);
  const time = `${at["hour"] ?? ""}:${at["minute"] ?? ""}`;
  const sameDay = at["day"] === today["day"] && at["month"] === today["month"];
  return sameDay ? time : `${time} ${at["day"] ?? ""}/${at["month"] ?? ""}`;
};
