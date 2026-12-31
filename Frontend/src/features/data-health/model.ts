import type { Schemas } from "../../api/client";

export type AlertKind = Schemas["DataHealthAlertKind"];
export type GapStatus = Schemas["GapStatus"];
export type PullBlock = Schemas["PullBlock"];
// Why nothing is pulled for an Ad Account: its credential, or the platform reports the account itself as inactive.
export type PullStop = PullBlock | "inactive";
export type HeatmapStatus = "ok" | "pending" | "gap_retrying" | "anomaly_hold";

export const HEATMAP_HOURS = 48;

const HOUR_MS = 3_600_000;
const REPORTING_OFFSET_MS = 7 * HOUR_MS;
const REPORTING_OFFSET_ISO = "+07:00";

export const KIND_ORDER: readonly AlertKind[] = [
  "credential_error",
  "ai_key_error",
  "anomaly",
  "gap",
  "untracked_account",
  "orphan_campaign",
  "unmapped_campaign",
  "app_mapping_conflict",
  "fx_provisional",
  "enrichment_down",
];

// These stop data from coming in or AI from running; the others leave numbers that need a look.
export const CRITICAL_KINDS: ReadonlySet<AlertKind> = new Set(["credential_error", "ai_key_error", "anomaly"]);

export const KIND_ACTIONS: Record<AlertKind, "release" | "autoRetry" | "resolve" | "openConnections"> = {
  credential_error: "openConnections",
  ai_key_error: "openConnections",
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
  // Hours without data, including the listed Gaps older than the heatmap window. A held hour has data, so it is only
  // an issue.
  gapHours: number;
  // The clock time the pulls run again, for a row with missing hours whose account waits for the platform's rate limit.
  retryTime: string | null;
  // Why no pull runs at all. Its missing hours stay missing until that changes.
  blockedBy: PullStop | null;
}

export interface Heatmap {
  slots: HeatmapSlot[];
  rows: HeatmapRow[];
  // Ad Accounts whose campaign and ad list still waits for a sync. It says nothing about the cost of any hour.
  structureWaiting: number;
  // Inactive Ad Accounts without an issue in the window that still miss older hours. Nothing is awaited from them, so
  // their rows look ok here while the freshness table lists them.
  inactiveWithOlderGaps: number;
}

export type AlertDetail =
  | { type: "anomaly"; rule: string; observed: string; baseline: string }
  | { type: "gap"; status: GapStatus; pull: string; lastSyncedAt: string | null }
  | { type: "credential"; code: string }
  | { type: "aiKey"; code: string }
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
  freshness: readonly Schemas["Freshness"][];
  now: Date;
}

// How long after an hour ends its pull may still be on its way; the backend check of today waits as long.
const SYNC_GRACE_MS = 20 * 60_000;

const shortId = (id: string): string => id.slice(0, 8);

// An Ad Account whose pulls are blocked has no retry to wait for.
const waitOf = (item: Schemas["Freshness"], now: number): number | null => {
  if (item.pull_blocked_by !== null) return null;
  const until = item.rate_limited_until === null ? Number.NaN : Date.parse(item.rate_limited_until);
  return until > now ? until : null;
};

const inactiveIds = (accounts: readonly Schemas["AdAccount"][]): ReadonlySet<string> =>
  new Set(accounts.filter((account) => account.platform_status === "inactive").map((account) => account.id));

export interface RateLimitWaits {
  accounts: number;
  retryTime: string;
}

export const rateLimitWaits = (freshness: readonly Schemas["Freshness"][], now: number): RateLimitWaits | null => {
  const waits = freshness.map((item) => waitOf(item, now)).filter((until) => until !== null);
  return waits.length === 0 ? null : { accounts: waits.length, retryTime: formatRetryTime(Math.max(...waits), now) };
};

export const buildHeatmap = ({ accounts, gaps, holds, freshness, now }: HeatmapInput): Heatmap => {
  const slots = slotsEndingAt(now);
  const inactive = inactiveIds(accounts);
  const index = new Map(slots.map((slot, position) => [slotKey(slot.date, slot.hour), position]));
  const rows = new Map<string, { account: AccountRef; cells: HeatmapStatus[] }>();
  const olderGaps = new Map<string, number>();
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
  // The Gap list only knows what the last scan wrote, so an hour that ended after the last sync would look ok. An Ad
  // Account the platform reports as inactive is not pulled any more, so nothing is awaited from it.
  const syncedAt = new Map(
    freshness.map((item) => [item.ad_account_id, item.last_synced_at === null ? 0 : Date.parse(item.last_synced_at)]),
  );
  for (const account of accounts) {
    const synced = syncedAt.get(account.id);
    if (!account.is_tracked || inactive.has(account.id) || synced === undefined) continue;
    for (const slot of slots) {
      const end = slotTime(slot.date, slot.hour) + HOUR_MS;
      if (end > synced && end + SYNC_GRACE_MS <= now.getTime()) mark(account, slot.date, slot.hour, "pending");
    }
  }
  // Only the hourly delivery pull carries the cost of an hour. The campaign and ad list and the by-country totals are
  // read once per day and filed under hour 0, so they never colour a cell.
  for (const gap of gaps) {
    if (gap.kind !== "delivery") continue;
    if (!index.has(slotKey(gap.reporting_date, gap.reporting_hour))) {
      olderGaps.set(gap.ad_account_id, (olderGaps.get(gap.ad_account_id) ?? 0) + 1);
    }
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
  const waits = new Map(freshness.map((item) => [item.ad_account_id, waitOf(item, now.getTime())]));
  const blocks = new Map(freshness.map((item) => [item.ad_account_id, item.pull_blocked_by]));
  const heatmapRows = ordered.map((row): HeatmapRow => {
    const stopped = inactive.has(row.account.id);
    const until = stopped ? null : (waits.get(row.account.id) ?? null);
    const missing = row.cells.filter((status) => status === "pending" || status === "gap_retrying").length;
    return {
      account: row.account,
      cells: row.cells,
      issues: row.cells.filter((status) => status !== "ok").length,
      gapHours: missing + (olderGaps.get(row.account.id) ?? 0),
      retryTime: missing > 0 && until !== null ? formatRetryTime(until, now.getTime()) : null,
      blockedBy: stopped ? "inactive" : (blocks.get(row.account.id) ?? null),
    };
  });
  return {
    slots,
    structureWaiting: new Set(gaps.filter((gap) => gap.kind === "structure").map((gap) => gap.ad_account_id)).size,
    inactiveWithOlderGaps: heatmapRows.filter(
      (row) => row.blockedBy === "inactive" && row.issues === 0 && row.gapHours > 0,
    ).length,
    rows: heatmapRows,
  };
};

const flatten = (ref: Record<string, unknown>): [string, string][] =>
  Object.entries(ref).map(([key, value]) => [
    key,
    typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : JSON.stringify(value),
  ]);

const refText = (alert: Schemas["DataHealthAlert"], key: string): string | null => {
  const value = alert.ref[key];
  return typeof value === "string" && value !== "" ? value : null;
};

const refPlatform = (alert: Schemas["DataHealthAlert"]): string | null => refText(alert, "platform");

const describeAlert = (alert: Schemas["DataHealthAlert"]): Pick<AlertRow, "subject" | "detail"> => {
  const code = refText(alert, "code") ?? "UNKNOWN";
  switch (alert.kind) {
    case "credential_error":
      return { subject: refText(alert, "label") ?? refPlatform(alert), detail: { type: "credential", code } };
    case "ai_key_error":
      return { subject: refText(alert, "provider"), detail: { type: "aiKey", code } };
    default:
      return { subject: null, detail: { type: "ref", entries: flatten(alert.ref) } };
  }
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
      detail: { type: "gap", status: gap.status, pull: gap.kind, lastSyncedAt: gap.last_synced_at },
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
      ...describeAlert(alert),
      time: Date.parse(alert.created_at),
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

// A time of today reads as the clock alone; any other day needs its date.
export const formatRetryTime = (time: number, now: number): string => {
  const text = formatDateTime(time);
  const dayOf = (instant: number): number => Math.floor((instant + REPORTING_OFFSET_MS) / (24 * HOUR_MS));
  return dayOf(time) === dayOf(now) ? text.slice(0, 5) : text;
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

// Freshness: the state comes from the newest successful sync (the pipeline is alive); the lag comes from the end of the
// newest successful hour (how far the data reaches). An hour cannot be complete before it ends, so the lag never
// reads as zero.
export const FRESH_MAX_MS = HOUR_MS;
export const LATE_MAX_MS = 4 * HOUR_MS;

// "inactive" is not a delay: the platform reports the account as inactive, so nothing is pulled for it.
export type FreshnessState = "fresh" | "late" | "stale" | "none" | "blocked" | "inactive";

export interface FreshnessRow {
  id: string;
  platform: string;
  name: string;
  latestDate: string | null;
  latestHour: number | null;
  // Null without data, and for an inactive Ad Account, which no data is awaited from.
  dataLagMs: number | null;
  syncedAt: number | null;
  state: FreshnessState;
  // Set when the state is "blocked".
  blockedBy: PullBlock | null;
  gapHours: number;
}

export type FreshnessSortColumn = "name" | "latest" | "synced" | "lag" | "gaps" | "state";

export interface FreshnessSort {
  columnId: FreshnessSortColumn;
  direction: "asc" | "desc";
}

export const freshnessStateOf = (syncedAt: number | null, now: number): FreshnessState => {
  if (syncedAt === null) return "none";
  const age = now - syncedAt;
  if (age <= FRESH_MAX_MS) return "fresh";
  if (age <= LATE_MAX_MS) return "late";
  return "stale";
};

const stateOf = (
  item: Schemas["Freshness"],
  syncedAt: number | null,
  now: number,
  stopped: boolean,
): FreshnessState => {
  if (stopped) return "inactive";
  return item.pull_blocked_by === null ? freshnessStateOf(syncedAt, now) : "blocked";
};

export const buildFreshnessRows = (
  items: readonly Schemas["Freshness"][],
  now: number,
  gapHours: ReadonlyMap<string, number> = new Map(),
  accounts: readonly Schemas["AdAccount"][] = [],
): FreshnessRow[] => {
  const inactive = inactiveIds(accounts);
  const rows = items.map((item): FreshnessRow => {
    const stopped = inactive.has(item.ad_account_id);
    const dataEnd =
      item.latest_ok_date !== null && item.latest_ok_hour !== null
        ? slotTime(item.latest_ok_date, item.latest_ok_hour) + HOUR_MS
        : null;
    const syncedAt = item.last_synced_at === null ? null : Date.parse(item.last_synced_at);
    return {
      id: item.ad_account_id,
      platform: item.platform,
      name: item.ad_account_name,
      latestDate: item.latest_ok_date,
      latestHour: item.latest_ok_hour,
      dataLagMs: dataEnd === null || stopped ? null : Math.max(0, now - dataEnd),
      syncedAt,
      state: stateOf(item, syncedAt, now, stopped),
      blockedBy: stopped ? null : item.pull_blocked_by,
      gapHours: gapHours.get(item.ad_account_id) ?? 0,
    };
  });
  // The most lagging first; the inactive ones last, because waiting does not bring their hours.
  return rows.sort(
    (a, b) =>
      Number(a.state === "inactive") - Number(b.state === "inactive") ||
      compareNullable(b.dataLagMs ?? Number.MAX_VALUE, a.dataLagMs ?? Number.MAX_VALUE),
  );
};

// An inactive Ad Account is not pulled any more, so it is never late; it only counts while one of its hours is a Gap.
export const awaitedFreshness = (
  items: readonly Schemas["Freshness"][],
  accounts: readonly Schemas["AdAccount"][],
  gapHours: ReadonlyMap<string, number>,
): Schemas["Freshness"][] => {
  const inactive = inactiveIds(accounts);
  return items.filter((item) => !inactive.has(item.ad_account_id) || (gapHours.get(item.ad_account_id) ?? 0) > 0);
};

export const needsAttention = (row: FreshnessRow): boolean => row.state !== "fresh" || row.gapHours > 0;

export interface FreshnessSummary {
  latestSyncMs: number | null;
  onTime: number;
  // The Ad Accounts that are pulled or should be; the inactive ones are counted apart.
  total: number;
  inactive: number;
}

export const summarizeFreshness = (rows: readonly FreshnessRow[]): FreshnessSummary => {
  const inactive = rows.filter((row) => row.state === "inactive").length;
  const synced = rows.flatMap((row) => (row.syncedAt === null ? [] : [row.syncedAt]));
  return {
    latestSyncMs: synced.length === 0 ? null : Math.max(...synced),
    onTime: rows.filter((row) => row.state === "fresh").length,
    total: rows.length - inactive,
    inactive,
  };
};

const STATE_RANK: Record<FreshnessState, number> = { blocked: 0, none: 1, stale: 2, late: 3, inactive: 4, fresh: 5 };

const compareNullable = (a: number | null, b: number | null): number => {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a - b;
};

export const sortFreshnessRows = (rows: readonly FreshnessRow[], sort: FreshnessSort): FreshnessRow[] => {
  const sign = sort.direction === "asc" ? 1 : -1;
  const compare = (a: FreshnessRow, b: FreshnessRow): number => {
    switch (sort.columnId) {
      case "name":
        return a.name.localeCompare(b.name);
      case "latest":
        return compareNullable(slotKeyOf(a), slotKeyOf(b));
      case "synced":
        return compareNullable(a.syncedAt, b.syncedAt);
      case "lag":
        return compareNullable(a.dataLagMs, b.dataLagMs);
      case "gaps":
        return a.gapHours - b.gapHours;
      case "state":
        return STATE_RANK[a.state] - STATE_RANK[b.state];
    }
  };
  return [...rows].sort((a, b) => sign * compare(a, b) || a.id.localeCompare(b.id));
};

const slotKeyOf = (row: FreshnessRow): number | null =>
  row.latestDate === null || row.latestHour === null ? null : slotTime(row.latestDate, row.latestHour);

// "45 phút", "2 giờ 14 phút", "3 giờ". The Vietnamese units come from the caller's locale strings.
export const formatLag = (ms: number, units: { hour: string; minute: string }): string => {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)} ${units.minute}`;
  if (rest === 0) return `${String(hours)} ${units.hour}`;
  return `${String(hours)} ${units.hour} ${String(rest)} ${units.minute}`;
};
