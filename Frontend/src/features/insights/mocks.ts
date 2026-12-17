import { delay, http, HttpResponse } from "msw";

import { API_BASE_PATH } from "../../api/client";
import { APPS } from "../../app/mocks/fixtures";

import { INSIGHT_STATUSES, LIFT_BASES } from "./model";

import type { Schemas } from "../../api/client";
import type { Insight, InsightStatus, LiftBasis, LiftRow } from "./model";
import type { HttpHandler } from "msw";

type Os = Schemas["Os"];

const ROOT = `*${API_BASE_PATH}`;
const MAX_DELAY_MS = 3000;
const WILSON_Z = 1.96;
const COMPUTED_ON = "2026-12-12";
const REVIEWER_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01";
const DEFAULT_LIMIT = 50;

const appId = (index: number): string => APPS[index]?.id ?? "";

const wilson = (wins: number, total: number): { low: number; high: number } => {
  const p = wins / total;
  const z2 = WILSON_Z * WILSON_Z;
  const centre = (p + z2 / (2 * total)) / (1 + z2 / total);
  const margin = (WILSON_Z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))) / (1 + z2 / total);
  return { low: centre - margin, high: centre + margin };
};

type Seed = [
  app: number,
  os: Os,
  platform: string,
  basis: LiftBasis,
  attribute: string,
  value: string,
  withN: number,
  withWins: number,
  withoutN: number,
  withoutWins: number,
];

const SEEDS: readonly Seed[] = [
  [0, "android", "meta", "mmp", "hook_type", "question", 34, 11, 112, 25],
  [0, "android", "meta", "mmp", "hook_type", "ugc", 52, 20, 94, 16],
  [0, "android", "meta", "mmp", "hook_type", "demo", 41, 8, 105, 28],
  [0, "android", "meta", "mmp", "format", "playable", 28, 12, 118, 24],
  [0, "android", "meta", "mmp", "format", "video", 90, 22, 56, 14],
  [0, "android", "meta", "mmp", "cta", "soft", 30, 7, 116, 29],
  [0, "android", "meta", "mmp", "pace_bucket", "fast", 46, 17, 100, 19],
  [0, "android", "meta", "mmp", "hook_seconds", "0-1", 38, 15, 108, 21],
  [0, "android", "tiktok", "mmp", "hook_type", "ugc", 61, 24, 45, 8],
  [0, "android", "tiktok", "mmp", "format", "video", 70, 20, 36, 10],
  [0, "android", "tiktok", "mmp", "concept", "before_after", 33, 14, 73, 14],
  [0, "ios", "meta", "mmp", "hook_type", "question", 25, 8, 88, 17],
  [0, "ios", "meta", "mmp", "format", "playable", 22, 9, 91, 16],
  [0, "ios", "meta", "mmp", "cta", "install_now", 40, 9, 73, 21],
  [1, "android", "google", "mmp", "format", "video", 55, 18, 40, 9],
  [1, "android", "google", "mmp", "concept", "relaxing", 29, 12, 66, 11],
  [1, "android", "google", "mmp", "audience", "casual", 44, 15, 51, 12],
  [1, "android", "meta", "platform_only", "hook_type", "ugc", 36, 14, 60, 11],
  [1, "android", "meta", "platform_only", "format", "static", 24, 4, 72, 20],
  [1, "android", "meta", "platform_only", "pace_bucket", "slow", 31, 6, 65, 18],
  [1, "android", "meta", "platform_only", "proof", "testimonial", 22, 9, 74, 14],
  [2, "ios", "tiktok", "mmp", "concept", "transformation", 27, 13, 55, 10],
  [2, "ios", "tiktok", "mmp", "hook_type", "question", 38, 10, 62, 21],
  [2, "ios", "tiktok", "mmp", "opening_visual", "closeup", 23, 11, 67, 12],
  [2, "android", "meta", "platform_only", "hook_type", "ugc", 42, 17, 58, 10],
  [2, "android", "meta", "platform_only", "aspect_ratio", "9:16", 80, 28, 22, 4],
];

const rowId = (index: number): string => `5e1f0000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;

const fixed = (value: number): string => value.toFixed(4);

const toLiftRow = (seed: Seed, index: number): LiftRow => {
  const [app, os, platform, basis, attribute, value, withN, withWins, withoutN, withoutWins] = seed;
  const withRate = withWins / withN;
  const withoutRate = withoutWins / withoutN;
  const withCi = wilson(withWins, withN);
  const withoutCi = wilson(withoutWins, withoutN);
  return {
    id: rowId(index),
    computed_on: COMPUTED_ON,
    basis,
    app_id: appId(app),
    os,
    platform,
    cohort_age: "d7",
    attribute,
    value,
    with_n: withN,
    without_n: withoutN,
    win_rate_with: fixed(withRate),
    win_rate_without: fixed(withoutRate),
    lift: fixed(withRate / withoutRate),
    ci_low: fixed(withCi.low / withoutCi.high),
    ci_high: fixed(withCi.high / withoutCi.low),
  };
};

export const LIFT_ROWS: readonly LiftRow[] = SEEDS.map(toLiftRow);

const liftIdAt = (index: number): string => rowId(index);

type InsightSeed = {
  status: InsightStatus;
  evidence: number[];
  code: string;
  text: string | null;
  scope: Insight["scope"];
  createdAt: string;
  reviewed: boolean;
};

const insightScope = (app: number, os: Os | null, platform: string | null): Insight["scope"] => ({
  app_id: appId(app),
  os,
  platform,
});

const INSIGHT_SEEDS: readonly InsightSeed[] = [
  {
    status: "proposed",
    evidence: [1],
    code: "ATTRIBUTE_LIFT_HIGH",
    text: "Hook kiểu UGC có Win Rate cao hơn 2,26 lần ở Block Jewel Puzzle trên Meta Android, khoảng tin cậy nằm trên 1,0.",
    scope: insightScope(0, "android", "meta"),
    createdAt: "2026-12-13T09:15:00+07:00",
    reviewed: false,
  },
  {
    status: "proposed",
    evidence: [3],
    code: "ATTRIBUTE_LIFT_HIGH",
    text: "Playable có Win Rate cao hơn 2,1 lần so với các format còn lại, mẫu 28 Creative.",
    scope: insightScope(0, "android", "meta"),
    createdAt: "2026-12-13T09:15:00+07:00",
    reviewed: false,
  },
  {
    status: "proposed",
    evidence: [8],
    code: "ATTRIBUTE_LIFT_HIGH",
    text: "Hook kiểu UGC trên TikTok Android cho Win Rate cao hơn 2,5 lần.",
    scope: insightScope(0, "android", "tiktok"),
    createdAt: "2026-12-13T09:15:00+07:00",
    reviewed: false,
  },
  {
    status: "proposed",
    evidence: [17],
    code: "ATTRIBUTE_LIFT_HIGH",
    text: null,
    scope: insightScope(1, "android", "meta"),
    createdAt: "2026-12-13T09:16:00+07:00",
    reviewed: false,
  },
  {
    status: "proposed",
    evidence: [21],
    code: "ATTRIBUTE_LIFT_HIGH",
    text: "Concept transformation có Win Rate cao hơn 2,4 lần trên TikTok iOS của FitPlan.",
    scope: insightScope(2, "ios", "tiktok"),
    createdAt: "2026-12-13T09:16:00+07:00",
    reviewed: false,
  },
  {
    status: "confirmed",
    evidence: [0],
    code: "ATTRIBUTE_LIFT_HIGH",
    text: "Hook dạng câu hỏi có Win Rate cao hơn 1,45 lần ở Meta Android.",
    scope: insightScope(0, "android", "meta"),
    createdAt: "2026-12-10T09:15:00+07:00",
    reviewed: true,
  },
  {
    status: "confirmed",
    evidence: [14],
    code: "ATTRIBUTE_LIFT_HIGH",
    text: "Video có Win Rate cao hơn 2,3 lần trên Google Android của Sort Master 3D.",
    scope: insightScope(1, "android", "google"),
    createdAt: "2026-12-09T09:15:00+07:00",
    reviewed: true,
  },
  {
    status: "retired",
    evidence: [2],
    code: "ATTRIBUTE_LIFT_LOW",
    text: "Hook demo có Win Rate thấp hơn nhóm còn lại, Lift 0,73.",
    scope: insightScope(0, "android", "meta"),
    createdAt: "2026-12-02T09:15:00+07:00",
    reviewed: true,
  },
];

const toInsight = (seed: InsightSeed, index: number): Insight => {
  const subject = seed.evidence.map((i) => LIFT_ROWS[i]).find((row) => row !== undefined);
  return {
    id: `1a5e0000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    status: seed.status,
    scope: seed.scope,
    statement_code: seed.code,
    params: {
      attribute: subject?.attribute ?? "",
      value: subject?.value ?? "",
      lift: subject === undefined ? "" : Number(subject.lift).toFixed(2),
    },
    evidence_lift_ids: seed.evidence.map(liftIdAt),
    ai_text_vi: seed.text,
    reviewed_by: seed.reviewed ? REVIEWER_ID : null,
    reviewed_at: seed.reviewed ? "2026-12-12T10:00:00+07:00" : null,
    created_at: seed.createdAt,
  };
};

const initialInsights = (): Insight[] => INSIGHT_SEEDS.map(toInsight);

let store: Insight[] = initialInsights();

export const resetInsightsMock = (): void => {
  store = initialInsights();
};

const errorBody = (code: string): Schemas["ErrorResponse"] => ({ code, params: {} });

const withControls = async (request: Request): Promise<Response | null> => {
  const wait = Number(request.headers.get("x-mock-delay"));
  if (Number.isFinite(wait) && wait > 0) await delay(Math.min(wait, MAX_DELAY_MS));
  if (request.headers.has("x-mock-error")) return HttpResponse.json(errorBody("MOCK_FORCED_ERROR"), { status: 500 });
  return null;
};

const toKnown = <T extends string>(values: readonly T[], raw: string | null): T | null =>
  values.find((value) => value === raw) ?? null;

const decodeCursor = (cursor: string | null): number => {
  const offset = cursor ? Number.parseInt(atob(cursor), 10) : 0;
  return Number.isFinite(offset) && offset >= 0 ? offset : 0;
};

const listInsights = (params: URLSearchParams): Schemas["InsightPage"] => {
  const status = toKnown(INSIGHT_STATUSES, params.get("status"));
  const wantedApp = params.get("app_id");
  const limit = Math.min(Math.max(Number.parseInt(params.get("limit") ?? "", 10) || DEFAULT_LIMIT, 1), 200);
  const filtered = store.filter(
    (insight) =>
      (status === null || insight.status === status) &&
      (wantedApp === null || insight.scope.app_id === null || insight.scope.app_id === wantedApp),
  );
  const offset = decodeCursor(params.get("cursor"));
  const next = offset + limit;
  return {
    items: filtered.slice(offset, next),
    next_cursor: next < filtered.length ? btoa(String(next)) : null,
  };
};

const listLift = (params: URLSearchParams): Schemas["LiftList"] => {
  const basis = toKnown(LIFT_BASES, params.get("basis")) ?? "mmp";
  const wanted = (key: string): string | null => params.get(key);
  return {
    items: LIFT_ROWS.filter(
      (row) =>
        row.basis === basis &&
        (wanted("app_id") === null || row.app_id === wanted("app_id")) &&
        (wanted("os") === null || row.os === wanted("os")) &&
        (wanted("platform") === null || row.platform === wanted("platform")) &&
        (wanted("attribute") === null || row.attribute === wanted("attribute")),
    ),
  };
};

const isReviewStatus = (value: unknown): value is Schemas["InsightReviewStatus"] =>
  value === "confirmed" || value === "retired";

export const insightsHandlers: HttpHandler[] = [
  http.get(`${ROOT}/insights`, async ({ request }) => {
    const forced = await withControls(request);
    return forced ?? HttpResponse.json(listInsights(new URL(request.url).searchParams));
  }),
  http.get(`${ROOT}/lift`, async ({ request }) => {
    const forced = await withControls(request);
    return forced ?? HttpResponse.json(listLift(new URL(request.url).searchParams));
  }),
  http.patch(`${ROOT}/insights/:id`, async ({ request, params }) => {
    const forced = await withControls(request);
    if (forced) return forced;
    const body: unknown = await request.json();
    const status = typeof body === "object" && body !== null && "status" in body ? body.status : undefined;
    if (!isReviewStatus(status)) return HttpResponse.json(errorBody("VALIDATION_FAILED"), { status: 422 });
    const index = store.findIndex((insight) => insight.id === params["id"]);
    const current = store[index];
    if (current === undefined) return HttpResponse.json(errorBody("INSIGHT_NOT_FOUND"), { status: 404 });
    const updated: Insight = {
      ...current,
      status,
      reviewed_by: REVIEWER_ID,
      reviewed_at: new Date().toISOString(),
    };
    store = store.map((insight, position) => (position === index ? updated : insight));
    return HttpResponse.json(updated);
  }),
];
