import type { Schemas } from "../../api/client";

export type AlertKind = Schemas["DataHealthAlertKind"];
export type GapStatus = Schemas["GapStatus"];
export type HeatmapStatus = "ok" | "pending" | "gap_retrying" | "anomaly_hold";

export const HEATMAP_HOURS = 48;

const HOUR_MS = 3_600_000;
const REPORTING_OFFSET_MS = 7 * HOUR_MS;
const REPORTING_OFFSET_ISO = "+07:00";

export const KIND_ORDER: readonly AlertKind[] = [
  "anomaly",
  "gap",
  "untracked_account",
  "orphan_campaign",
  "unmapped_campaign",
  "app_mapping_conflict",
  "fx_provisional",
  "enrichment_down",
];

export const STRIP_KINDS: readonly AlertKind[] = [
  "gap",
  "anomaly",
  "orphan_campaign",
  "untracked_account",
  "fx_provisional",
  "enrichment_down",
];

export const KIND_ACTIONS: Record<AlertKind, "release" | "autoRetry" | "resolve"> = {
  anomaly: "release",
  gap: "autoRetry",
  orphan_campaign: "resolve",
  untracked_account: "resolve",
  unmapped_campaign: "resolve",
  enrichment_down: "resolve",
  fx_provisional: "resolve",
  app_mapping_conflict: "resolve",
};

export interface HeatmapSlot {
  date: string;
  hour: number;
}

export interface AccountRef {
  id: string;
  name: string;
  platform: string;
}

export interface HeatmapRow {
  account: AccountRef;
  cells: HeatmapStatus[];
  issues: number;
}

export interface Heatmap {
  slots: HeatmapSlot[];
  rows: HeatmapRow[];
}

export type AlertDetail =
  | { type: "anomaly"; rule: string; observed: string; baseline: string }
  | { type: "gap"; status: GapStatus; lastSyncedAt: string | null }
  | { type: "ref"; entries: [string, string][] };

export interface AlertRow {
  id: string;
  kind: AlertKind;
  platform: string | null;
  subject: string | null;
  time: number;
  detail: AlertDetail;
  holdId: string | null;
}

export interface AlertSort {
  columnId: "kind" | "subject" | "time";
  direction: "asc" | "desc";
}

const pad = (value: number): string => String(value).padStart(2, "0");

export const slotsEndingAt = (now: Date, hours: number = HEATMAP_HOURS): HeatmapSlot[] => {
  const lastHour = Math.floor((now.getTime() + REPORTING_OFFSET_MS) / HOUR_MS);
  return Array.from({ length: hours }, (_, index) => {
    const shifted = new Date((lastHour - (hours - 1 - index)) * HOUR_MS);
    return { date: shifted.toISOString().slice(0, 10), hour: shifted.getUTCHours() };
  });
};

export const slotKey = (date: string, hour: number): string => `${date}#${String(hour)}`;

const slotTime = (date: string, hour: number): number =>
  Date.parse(`${date}T${pad(hour)}:00:00${REPORTING_OFFSET_ISO}`);

const STATUS_RANK: Record<HeatmapStatus, number> = { ok: 0, pending: 1, gap_retrying: 2, anomaly_hold: 3 };

const worse = (current: HeatmapStatus, next: HeatmapStatus): HeatmapStatus =>
  STATUS_RANK[next] > STATUS_RANK[current] ? next : current;

export interface HeatmapInput {
  accounts: readonly Schemas["AdAccount"][];
  gaps: readonly Schemas["Gap"][];
  holds: readonly Schemas["AnomalyHold"][];
  now: Date;
}

const shortId = (id: string): string => id.slice(0, 8);

export const buildHeatmap = ({ accounts, gaps, holds, now }: HeatmapInput): Heatmap => {
  const slots = slotsEndingAt(now);
  const index = new Map(slots.map((slot, position) => [slotKey(slot.date, slot.hour), position]));
  const rows = new Map<string, { account: AccountRef; cells: HeatmapStatus[] }>();
  const ensure = (account: AccountRef): { account: AccountRef; cells: HeatmapStatus[] } => {
    const existing = rows.get(account.id);
    if (existing) return existing;
    const created = { account, cells: slots.map((): HeatmapStatus => "ok") };
    rows.set(account.id, created);
    return created;
  };
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  for (const account of accounts) {
    if (account.is_tracked) ensure({ id: account.id, name: account.name, platform: account.platform });
  }
  const mark = (account: AccountRef, date: string, hour: number, status: HeatmapStatus): void => {
    const row = ensure(account);
    const position = index.get(slotKey(date, hour));
    const current = position === undefined ? undefined : row.cells[position];
    if (position !== undefined && current !== undefined) row.cells[position] = worse(current, status);
  };
  for (const gap of gaps) {
    mark(
      { id: gap.ad_account_id, name: gap.ad_account_name, platform: gap.platform },
      gap.reporting_date,
      gap.reporting_hour,
      gap.status,
    );
  }
  for (const hold of holds) {
    if (hold.status !== "open") continue;
    const name = names.get(hold.ad_account_id) ?? shortId(hold.ad_account_id);
    mark(
      { id: hold.ad_account_id, name, platform: hold.platform },
      hold.reporting_date,
      hold.reporting_hour,
      "anomaly_hold",
    );
  }
  const ordered = [...rows.values()].sort(
    (a, b) => a.account.platform.localeCompare(b.account.platform) || a.account.name.localeCompare(b.account.name),
  );
  return {
    slots,
    rows: ordered.map((row) => ({
      account: row.account,
      cells: row.cells,
      issues: row.cells.filter((status) => status !== "ok").length,
    })),
  };
};

const flatten = (ref: Record<string, unknown>): [string, string][] =>
  Object.entries(ref).map(([key, value]) => [
    key,
    typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : JSON.stringify(value),
  ]);

const refPlatform = (alert: Schemas["DataHealthAlert"]): string | null => {
  const value = alert.ref["platform"];
  return typeof value === "string" ? value : null;
};

export interface AlertRowsInput {
  accounts: readonly Schemas["AdAccount"][];
  gaps: readonly Schemas["Gap"][];
  holds: readonly Schemas["AnomalyHold"][];
  alerts: readonly Schemas["DataHealthAlert"][];
}

export const buildAlertRows = ({ accounts, gaps, holds, alerts }: AlertRowsInput): AlertRow[] => {
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const rows: AlertRow[] = [];
  for (const gap of gaps) {
    rows.push({
      id: `gap:${gap.ad_account_id}:${gap.reporting_date}:${String(gap.reporting_hour)}:${gap.kind}`,
      kind: "gap",
      platform: gap.platform,
      subject: gap.ad_account_name,
      time: slotTime(gap.reporting_date, gap.reporting_hour),
      detail: { type: "gap", status: gap.status, lastSyncedAt: gap.last_synced_at },
      holdId: null,
    });
  }
  for (const hold of holds) {
    if (hold.status !== "open") continue;
    rows.push({
      id: `hold:${hold.id}`,
      kind: "anomaly",
      platform: hold.platform,
      subject: names.get(hold.ad_account_id) ?? shortId(hold.ad_account_id),
      time: slotTime(hold.reporting_date, hold.reporting_hour),
      detail: { type: "anomaly", rule: hold.rule, observed: hold.observed, baseline: hold.baseline },
      holdId: hold.id,
    });
  }
  for (const alert of alerts) {
    if (alert.status !== "open" || alert.kind === "gap" || alert.kind === "anomaly") continue;
    rows.push({
      id: `alert:${alert.id}`,
      kind: alert.kind,
      platform: refPlatform(alert),
      subject: null,
      time: Date.parse(alert.created_at),
      detail: { type: "ref", entries: flatten(alert.ref) },
      holdId: null,
    });
  }
  return sortAlertRows(rows, null);
};

const compareTime = (a: AlertRow, b: AlertRow): number =>
  (Number.isNaN(b.time) ? 0 : b.time) - (Number.isNaN(a.time) ? 0 : a.time);

const compareDefault = (a: AlertRow, b: AlertRow): number =>
  KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || compareTime(a, b) || a.id.localeCompare(b.id);

export const sortAlertRows = (rows: readonly AlertRow[], sort: AlertSort | null): AlertRow[] => {
  const factor = sort?.direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (sort === null) return compareDefault(a, b);
    switch (sort.columnId) {
      case "kind":
        return (KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)) * factor || compareDefault(a, b);
      case "subject":
        return (a.subject ?? "").localeCompare(b.subject ?? "") * factor || compareDefault(a, b);
      case "time":
        return -compareTime(a, b) * factor || compareDefault(a, b);
    }
  });
};

export const countByKind = (rows: readonly AlertRow[]): Record<AlertKind, number> => {
  const counts = Object.fromEntries(KIND_ORDER.map((kind) => [kind, 0])) as Record<AlertKind, number>;
  for (const row of rows) counts[row.kind] += 1;
  return counts;
};

export const formatDateTime = (time: number): string => {
  if (Number.isNaN(time)) return "—";
  const shifted = new Date(time + REPORTING_OFFSET_MS);
  const clock = `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
  return `${clock} ${pad(shifted.getUTCDate())}/${pad(shifted.getUTCMonth() + 1)}`;
};

export const formatSlotDate = (date: string): string => {
  const [, month, day] = date.split("-");
  return `${day ?? ""}/${month ?? ""}`;
};

export const toRatio = (observed: string, baseline: string): string => {
  const base = Number(baseline);
  return base > 0 ? (Number(observed) / base).toFixed(1) : "—";
};

export const filterAlertsByPlatform = (
  alerts: readonly Schemas["DataHealthAlert"][],
  platform: string,
): Schemas["DataHealthAlert"][] =>
  platform === "all"
    ? [...alerts]
    : alerts.filter((alert) => {
        const value = refPlatform(alert);
        return value === null || value === platform;
      });

export interface TruncatedLists {
  gaps: boolean;
  holds: boolean;
  alerts: boolean;
}

export const partialKinds = ({ gaps, holds, alerts }: TruncatedLists): Set<AlertKind> =>
  new Set(
    KIND_ORDER.filter((kind) => {
      if (kind === "gap") return gaps;
      if (kind === "anomaly") return holds;
      return alerts;
    }),
  );
