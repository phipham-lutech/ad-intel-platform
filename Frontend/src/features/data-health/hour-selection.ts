import { useEffect, useMemo, useState } from "react";

import { useFollowHours } from "./api";
import { slotKey } from "./model";

import type { HourSyncItem } from "./api";
import type { Heatmap, HeatmapRow } from "./model";

// How long a sent hour is watched. One that is still open after that can be picked again.
export const FOLLOW_MS = 3 * 60_000;

const NONE: ReadonlySet<string> = new Set();

export const hourKey = (accountId: string, date: string, hour: number): string => `${accountId}|${slotKey(date, hour)}`;

interface PickableHour {
  accountId: string;
  date: string;
  hour: number;
}

export type PickableHours = ReadonlyMap<string, PickableHour>;

// The hours a new pull can change: every cell that is not ok, unless nothing is pulled for its Ad Account at all.
export const pickableHours = ({ slots, rows }: Pick<Heatmap, "slots" | "rows">): PickableHours => {
  const hours = new Map<string, PickableHour>();
  for (const row of rows) {
    if (row.blockedBy !== null) continue;
    slots.forEach(({ date, hour }, index) => {
      if (row.cells[index] === "ok") return;
      hours.set(hourKey(row.account.id, date, hour), { accountId: row.account.id, date, hour });
    });
  }
  return hours;
};

export const hourSyncItems = (hours: readonly PickableHour[]): HourSyncItem[] => {
  const items = new Map<string, HourSyncItem>();
  for (const { accountId, date, hour } of hours) {
    const key = `${accountId}|${date}`;
    const item = items.get(key) ?? { ad_account_id: accountId, reporting_date: date, hours: [] };
    item.hours.push(hour);
    items.set(key, item);
  }
  return [...items.values()];
};

export interface HourSelection {
  pickable: PickableHours;
  picked: ReadonlySet<string>;
  // Sent hours whose data has not arrived yet.
  sent: ReadonlySet<string>;
  toggle: (key: string) => void;
  toggleRow: (row: HeatmapRow) => void;
  clear: () => void;
  // Called when the request is accepted; hours picked in the meantime stay picked.
  markSent: (keys: ReadonlySet<string>) => void;
}

const only = (keys: ReadonlySet<string>, keep: (key: string) => boolean): ReadonlySet<string> =>
  new Set([...keys].filter(keep));

// An hour that turns ok leaves the heatmap's open hours, so both sets are read against those.
export const useHourSelection = (heatmap: Heatmap | null): HourSelection => {
  const [chosen, setChosen] = useState(NONE);
  const [requested, setRequested] = useState(NONE);
  const pickable = useMemo<PickableHours>(() => (heatmap === null ? new Map() : pickableHours(heatmap)), [heatmap]);
  const sent = useMemo(() => only(requested, (key) => pickable.has(key)), [requested, pickable]);
  const picked = useMemo(() => only(chosen, (key) => pickable.has(key) && !sent.has(key)), [chosen, pickable, sent]);

  useFollowHours(sent.size > 0);
  useEffect(() => {
    if (requested.size === 0) return undefined;
    const timer = setTimeout(() => {
      setRequested(NONE);
    }, FOLLOW_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [requested]);

  const toggleAll = (keys: readonly string[]): void => {
    const next = new Set(picked);
    const add = keys.some((key) => !next.has(key));
    for (const key of keys) {
      if (add) next.add(key);
      else next.delete(key);
    }
    setChosen(next);
  };

  return {
    pickable,
    picked,
    sent,
    toggle: (key) => {
      toggleAll([key]);
    },
    toggleRow: (row) => {
      toggleAll(
        [...pickable].filter(([key, hour]) => hour.accountId === row.account.id && !sent.has(key)).map(([key]) => key),
      );
    },
    clear: () => {
      setChosen(NONE);
    },
    markSent: (keys) => {
      setRequested((current) => new Set([...current, ...keys]));
      setChosen((current) => only(current, (key) => !keys.has(key)));
    },
  };
};
