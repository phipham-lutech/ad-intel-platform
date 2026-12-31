import { http, HttpResponse } from "msw";

import { createKeyUsageHandlers } from "./key-usage-mocks";

import type { Schemas } from "../../api/client";
import type { HttpHandler } from "msw";

type Hold = Schemas["AnomalyHold"];
type Account = Schemas["AdAccount"];

const HOUR_MS = 3_600_000;
const REPORTING_OFFSET_MS = 7 * HOUR_MS;
const OPERATOR_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01";

const makeAccount = (n: number, platform: string, name: string, tracked: boolean): Account => ({
  id: `5a1f0000-0000-4000-8000-00000000000${String(n)}`,
  platform,
  external_id: `ext_${String(n)}`,
  name,
  currency: "VND",
  timezone: "Asia/Ho_Chi_Minh",
  is_tracked: tracked,
  credential_id: null,
  last_seen_spend_at: null,
  platform_status: "active",
  platform_status_reason: null,
  status_checked_at: null,
});

const META_VN = makeAccount(1, "meta", "LT Games VN 01", true);
const META_SEA = makeAccount(2, "meta", "LT Games SEA 02", true);
const GOOGLE_VN = makeAccount(3, "google", "LT Google VN", true);
const GOOGLE_US = makeAccount(4, "google", "LT Google US", true);
const TIKTOK_VN = makeAccount(5, "tiktok", "LT TikTok VN", true);
const TIKTOK_TEST = makeAccount(6, "tiktok", "LT TikTok Test", false);
const ACCOUNTS: Account[] = [META_VN, META_SEA, GOOGLE_VN, GOOGLE_US, TIKTOK_VN, TIKTOK_TEST];

const slotAt = (now: number, hoursAgo: number): { reporting_date: string; reporting_hour: number } => {
  const shifted = new Date(Math.floor((now + REPORTING_OFFSET_MS) / HOUR_MS) * HOUR_MS - hoursAgo * HOUR_MS);
  return { reporting_date: shifted.toISOString().slice(0, 10), reporting_hour: shifted.getUTCHours() };
};

const isoAt = (now: number, minutesAgo: number): string => new Date(now - minutesAgo * 60_000).toISOString();

const makeGap = (account: Account, hoursAgo: number, status: Schemas["GapStatus"], now: number): Schemas["Gap"] => ({
  platform: account.platform,
  ad_account_id: account.id,
  ad_account_name: account.name,
  ...slotAt(now, hoursAgo),
  kind: "delivery",
  status,
  last_synced_at: status === "gap_retrying" ? isoAt(now, 35) : null,
});

const makeHold = (
  n: number,
  account: Account,
  hoursAgo: number,
  rule: string,
  values: [string, string],
  now: number,
): Hold => ({
  id: `c0de0000-0000-4000-8000-00000000000${String(n)}`,
  platform: account.platform,
  ad_account_id: account.id,
  ...slotAt(now, hoursAgo),
  rule,
  observed: values[0],
  baseline: values[1],
  status: "open",
  resolved_by: null,
  created_at: isoAt(now, hoursAgo * 60 - 15),
});

const makeAlert = (
  n: number,
  kind: Schemas["DataHealthAlertKind"],
  ref: Record<string, unknown>,
  minutesAgo: number,
  now: number,
): Schemas["DataHealthAlert"] => ({
  id: `a1e70000-0000-4000-8000-00000000000${String(n)}`,
  kind,
  ref,
  status: "open",
  created_at: isoAt(now, minutesAgo),
});

let released = new Set<string>();
let syncedHours = new Set<string>();

export const resetDataHealthMocks = (): void => {
  released = new Set();
  syncedHours = new Set();
};

const holdsAt = (now: number): Hold[] =>
  [
    makeHold(1, META_VN, 6, "SPEND_SPIKE", ["5120.0000", "640.0000"], now),
    makeHold(2, GOOGLE_VN, 20, "INSTALL_DROP", ["12.0000", "96.0000"], now),
    makeHold(3, TIKTOK_VN, 31, "LINK_CLICK_DROP", ["40.0000", "410.0000"], now),
  ].map((hold) => (released.has(hold.id) ? { ...hold, status: "released", resolved_by: OPERATOR_ID } : hold));

const hourOf = (accountId: string, date: string, hour: number): string => `${accountId}|${date}|${String(hour)}`;

const allGapsAt = (now: number): Schemas["Gap"][] => [
  makeGap(META_VN, 2, "gap_retrying", now),
  makeGap(META_VN, 3, "gap_retrying", now),
  makeGap(META_SEA, 13, "pending", now),
  makeGap(GOOGLE_US, 27, "gap_retrying", now),
  makeGap(GOOGLE_VN, 40, "pending", now),
];

const gapsAt = (now: number): Schemas["Gap"][] =>
  allGapsAt(now).filter((gap) => !syncedHours.has(hourOf(gap.ad_account_id, gap.reporting_date, gap.reporting_hour)));

// One row per tracked Ad Account, covering each freshness state: on time, late, stale, and never synced.
const freshnessAt = (now: number): Schemas["Freshness"][] => {
  const row = (
    account: Account,
    latestHoursAgo: number | null,
    syncMinutesAgo: number | null,
  ): Schemas["Freshness"] => {
    const slot = latestHoursAgo === null ? null : slotAt(now, latestHoursAgo);
    return {
      platform: account.platform,
      ad_account_id: account.id,
      ad_account_name: account.name,
      latest_ok_date: slot?.reporting_date ?? null,
      latest_ok_hour: slot?.reporting_hour ?? null,
      last_synced_at: syncMinutesAgo === null ? null : isoAt(now, syncMinutesAgo),
      rate_limited_until: account.id === META_VN.id ? isoAt(now, -8) : null,
      pull_blocked_by: account.id === GOOGLE_VN.id ? "credential_error" : null,
    };
  };
  return [
    row(META_VN, 2, 20),
    row(META_SEA, 14, 180),
    row(GOOGLE_VN, 40, 360),
    row(GOOGLE_US, 4, 45),
    row(TIKTOK_VN, null, null),
  ];
};

const alertsAt = (now: number): Schemas["DataHealthAlert"][] => [
  makeAlert(1, "orphan_campaign", { adjust_campaign: "bj_us_ios_0412", installs: 184 }, 95, now),
  makeAlert(2, "orphan_campaign", { adjust_campaign: "sm_vn_and_0307", installs: 41 }, 240, now),
  makeAlert(3, "untracked_account", { ad_account_id: TIKTOK_TEST.id, platform: "tiktok" }, 410, now),
  makeAlert(4, "unmapped_campaign", { campaign_id: "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21" }, 130, now),
  makeAlert(
    6,
    "credential_error",
    { platform: "google", credential_id: "c-1", label: "Google Ads MCC", code: "SECRET_UNREADABLE" },
    35,
    now,
  ),
  makeAlert(7, "ai_key_error", { provider: "gemini_gateway", code: "invalid_key" }, 50, now),
  makeAlert(5, "fx_provisional", { currency: "VND", date: slotAt(now, 3).reporting_date }, 60, now),
];

const summaryAt = (now: number, platform: string | null): Schemas["DataHealthSummary"] => {
  const alertsOf = (kind: Schemas["DataHealthAlertKind"]): number =>
    alertsAt(now).filter((alert) => {
      const tagged = alert.ref["platform"];
      return alert.kind === kind && (typeof tagged !== "string" || matches(tagged, platform));
    }).length;
  return {
    counts: {
      gap: gapsAt(now).filter((gap) => matches(gap.platform, platform)).length,
      anomaly: holdsAt(now).filter((hold) => hold.status === "open" && matches(hold.platform, platform)).length,
      credential_error: alertsOf("credential_error"),
      ai_key_error: alertsOf("ai_key_error"),
      orphan_campaign: alertsOf("orphan_campaign"),
      untracked_account: alertsOf("untracked_account"),
      unmapped_campaign: alertsOf("unmapped_campaign"),
      enrichment_down: alertsOf("enrichment_down"),
      fx_provisional: alertsOf("fx_provisional"),
      app_mapping_conflict: alertsOf("app_mapping_conflict"),
    },
  };
};

const page = <T>(items: T[]): { items: T[]; next_cursor: null } => ({ items, next_cursor: null });

const matches = (value: string, wanted: string | null): boolean =>
  wanted === null || wanted === "all" || value === wanted;

export const createDataHealthHandlers = (root: string): HttpHandler[] => [
  ...createKeyUsageHandlers(root),
  // Only answers the tracked-account query of this screen; other /ad-accounts calls fall through to the shared mocks.
  http.get(`${root}/ad-accounts`, ({ request }) => {
    const params = new URL(request.url).searchParams;
    if (params.get("is_tracked") !== "true") return undefined;
    return HttpResponse.json(
      page(ACCOUNTS.filter((account) => account.is_tracked && matches(account.platform, params.get("platform")))),
    );
  }),
  http.get(`${root}/data-health/summary`, ({ request }) =>
    HttpResponse.json(summaryAt(Date.now(), new URL(request.url).searchParams.get("platform"))),
  ),
  http.get(`${root}/data-health/gaps`, ({ request }) => {
    const platform = new URL(request.url).searchParams.get("platform");
    return HttpResponse.json(page(gapsAt(Date.now()).filter((gap) => matches(gap.platform, platform))));
  }),
  http.get(`${root}/data-health/freshness`, ({ request }) => {
    const platform = new URL(request.url).searchParams.get("platform");
    return HttpResponse.json(page(freshnessAt(Date.now()).filter((row) => matches(row.platform, platform))));
  }),
  http.get(`${root}/data-health/anomaly-holds`, ({ request }) => {
    const params = new URL(request.url).searchParams;
    const status = params.get("status");
    return HttpResponse.json(
      page(
        holdsAt(Date.now()).filter(
          (hold) => matches(hold.platform, params.get("platform")) && (status === null || hold.status === status),
        ),
      ),
    );
  }),
  http.post(`${root}/data-health/anomaly-holds/:id/release`, ({ params }) => {
    const id = String(params["id"]);
    const hold = holdsAt(Date.now()).find((candidate) => candidate.id === id);
    if (!hold) return HttpResponse.json({ code: "ANOMALY_HOLD_NOT_FOUND", params: {} }, { status: 404 });
    if (hold.status === "released") {
      return HttpResponse.json({ code: "ANOMALY_HOLD_ALREADY_RELEASED", params: {} }, { status: 409 });
    }
    released.add(id);
    return HttpResponse.json({ ...hold, status: "released", resolved_by: OPERATOR_ID });
  }),
  http.get(`${root}/data-health/reconciliation`, () =>
    HttpResponse.json({
      last_run_at: "2026-12-19T20:00:00Z",
      last_failed_at: "2026-12-18T20:00:00Z",
      last_error: null,
      suspect_hours: 3,
    }),
  ),
  http.post(`${root}/data-health/reconcile`, () => HttpResponse.json({ status: "queued" }, { status: 202 })),
  http.post<never, Schemas["HourSyncRequest"]>(`${root}/data-health/sync-hours`, async ({ request }) => {
    const { items } = await request.json();
    for (const item of items) {
      for (const hour of item.hours) syncedHours.add(hourOf(item.ad_account_id, item.reporting_date, hour));
    }
    return HttpResponse.json({ status: "queued" }, { status: 202 });
  }),
  http.get(`${root}/data-health/alerts`, () => HttpResponse.json(page(alertsAt(Date.now())))),
];
