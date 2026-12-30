import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { toApiError } from "../../api/client";
import { getClient } from "../../app/api";

import { DATA_HEALTH_KEY, REFRESH_MS } from "./api";

import type { ApiError, Schemas } from "../../api/client";
import type { UseQueryResult } from "@tanstack/react-query";

export type KeyUsage = Schemas["KeyUsage"];
export type KeyRequestDay = Schemas["KeyRequestDay"];
export type CountedDay = KeyRequestDay & { requests: number };

export const KEY_RANGES = [7, 30, 90] as const;
export type KeyRange = (typeof KEY_RANGES)[number];

const DAY_MS = 86_400_000;
const REPORTING_OFFSET_MS = 7 * 3_600_000;
const WEEK_DAYS = 7;

export const useKeyUsage = (): UseQueryResult<Schemas["KeyUsageList"], ApiError> =>
  useQuery<Schemas["KeyUsageList"], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "keys"],
    queryFn: async () => {
      const { data, error, response } = await getClient().GET("/data-health/keys");
      if (data === undefined) throw toApiError(error, response.status);
      return data;
    },
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });

export const useKeyRequestDays = (
  id: string | null,
  days: KeyRange,
): UseQueryResult<Schemas["KeyRequestDays"], ApiError> =>
  useQuery<Schemas["KeyRequestDays"], ApiError>({
    queryKey: [DATA_HEALTH_KEY, "keys", id, days],
    queryFn: async () => {
      const { data, error, response } = await getClient().GET("/data-health/keys/{id}/requests", {
        params: { path: { id: id ?? "" }, query: { days } },
      });
      if (data === undefined) throw toApiError(error, response.status);
      return data;
    },
    enabled: id !== null,
    refetchInterval: REFRESH_MS,
  });

export const countedDays = (days: readonly KeyRequestDay[]): CountedDay[] =>
  days.filter((day): day is CountedDay => day.requests !== null);

export const busiestDay = (days: readonly CountedDay[]): CountedDay | null =>
  days.reduce<CountedDay | null>((top, day) => (day.requests > (top?.requests ?? 0) ? day : top), null);

// The first counted day when the counting began inside the last 7 days, so their sum covers fewer days than it says.
export const partialWeekFrom = (countedFrom: string | null, now: number): string | null => {
  if (countedFrom === null) return null;
  const weekStart = new Date(now + REPORTING_OFFSET_MS - (WEEK_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  return countedFrom > weekStart ? countedFrom : null;
};

export type KeySortColumn = "name" | "status" | "today" | "yesterday" | "week";

const STATUS_ORDER: Record<Schemas["KeyStatus"], number> = {
  error: 0,
  cooling: 1,
  active: 2,
  disabled: 3,
  inactive: 3,
};

const SORT_VALUE: Record<KeySortColumn, (key: KeyUsage) => string | number | null> = {
  name: (key) => `${key.provider} ${key.label ?? ""}`,
  status: (key) => STATUS_ORDER[key.status],
  today: (key) => key.requests_today,
  yesterday: (key) => key.requests_yesterday,
  week: (key) => key.requests_last_7_days,
};

export const isKeySortColumn = (id: string): id is KeySortColumn => id in SORT_VALUE;

// A key without a count stays last in both directions.
export const sortKeys = (keys: readonly KeyUsage[], columnId: KeySortColumn, direction: "asc" | "desc"): KeyUsage[] => {
  const sign = direction === "asc" ? 1 : -1;
  return [...keys].sort((left, right) => {
    const a = SORT_VALUE[columnId](left);
    const b = SORT_VALUE[columnId](right);
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    if (typeof a === "string" || typeof b === "string") return sign * String(a).localeCompare(String(b), "vi");
    return sign * (a - b);
  });
};
