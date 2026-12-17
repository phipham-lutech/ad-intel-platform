import { delay, http, HttpResponse } from "msw";

import { API_BASE_PATH } from "../../api/client";
import { createMockHandlers } from "../../api/mocks/handlers";
import { attributeIntelHandlers } from "../../features/attribute-intel/mocks";
import { MOCK_PASSWORD, MOCK_TOTP } from "../../features/auth/mocks/handlers";
import { campaignHandlers } from "../../features/campaigns/mocks/handlers";
import { creativeHandlers } from "../../features/creatives/mocks/handlers";
import { createDataHealthHandlers } from "../../features/data-health/mocks";
import { insightsHandlers } from "../../features/insights/mocks";
import { createAccessMockHandlers, createAccessStore } from "../../features/settings/access/mocks/handlers";
import { createSettingsMock } from "../../features/settings/mocks/handlers";
import { SETTINGS_PERMISSIONS } from "../../features/settings/mocks/seed";

import { APPS, CAMPAIGNS } from "./fixtures";
import { buildOverview } from "./overview";

import type { Schemas } from "../../api/client";
import type { HttpHandler, JsonBodyType } from "msw";

type CampaignRow = Schemas["CampaignRow"];
type CampaignSort = Schemas["CampaignSort"];

const ROOT = `*${API_BASE_PATH}`;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_DELAY_MS = 3000;
const LABELS: readonly Schemas["Label"][] = ["winner", "candidate", "learning", "fatigued", "underperform"];
const SORT_KEYS: readonly CampaignSort[] = ["spend", "cpi", "roas_d7", "score", "opportunity", "name"];
const ME_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01";

const errorBody = (code: string): Schemas["ErrorResponse"] => ({ code, params: {} });

const SESSION: Schemas["Session"] = {
  csrf_token: "mock-csrf-token",
  user: {
    id: ME_ID,
    email: "minh.tran@lutech.vn",
    display_name: "Trần Minh",
    roles: ["operator"],
    permissions: [
      "overview.view",
      "campaigns.view",
      "campaigns.request_recommendation",
      "creatives.view",
      "creatives.edit_attributes",
      "creatives.merge_split",
      "insights.view",
      "insights.review",
      "data-health.view",
      ...SETTINGS_PERMISSIONS,
    ],
    app_scope: { all: true, app_ids: [] },
    step_up_expires_at: null,
    two_factor_enabled: false,
    two_factor_required: false,
  },
};

const sortValue = (row: CampaignRow, key: CampaignSort): string | number | null => {
  switch (key) {
    case "name":
      return row.name;
    case "spend":
      return Number(row.spend);
    case "cpi":
      return row.cpi.pending ? null : Number(row.cpi.value);
    case "roas_d7":
      return row.roas_d7.pending ? null : Number(row.roas_d7.value);
    case "score":
      return row.score === null ? null : Number(row.score);
    case "opportunity":
      return row.opportunity === null ? null : Number(row.opportunity);
  }
};

const compare = (left: string | number, right: string | number): number =>
  typeof left === "string" || typeof right === "string" ? String(left).localeCompare(String(right)) : left - right;

const sortRows = (rows: CampaignRow[], key: CampaignSort | null, direction: "asc" | "desc"): CampaignRow[] => {
  if (key === null) return rows;
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return compare(left, right) * factor;
  });
};

const decodeCursor = (cursor: string | null): number => {
  if (!cursor) return 0;
  const offset = Number.parseInt(atob(cursor), 10);
  return Number.isFinite(offset) && offset >= 0 ? offset : 0;
};

const toKnown = <T extends string>(values: readonly T[], raw: string | null): T | null =>
  values.find((value) => value === raw) ?? null;

const withControls = async (request: Request): Promise<Response | null> => {
  const wait = Number(request.headers.get("x-mock-delay"));
  if (Number.isFinite(wait) && wait > 0) await delay(Math.min(wait, MAX_DELAY_MS));
  if (request.headers.has("x-mock-error")) {
    return HttpResponse.json(errorBody("MOCK_FORCED_ERROR"), { status: 500 });
  }
  return null;
};

const matchesFilter = (value: string, wanted: string | null): boolean =>
  wanted === null || wanted === "all" || value === wanted;

const listCampaigns = (params: URLSearchParams): Schemas["CampaignPage"] => {
  const label = toKnown(LABELS, params.get("label"));
  const limit = Math.min(Math.max(Number.parseInt(params.get("limit") ?? "", 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const query = params.get("q")?.toLowerCase() ?? "";
  const filtered = CAMPAIGNS.filter(
    (row) =>
      matchesFilter(row.app_id ?? "", params.get("app_id")) &&
      matchesFilter(row.os, params.get("os")) &&
      matchesFilter(row.platform, params.get("platform")) &&
      (label === null || row.label === label) &&
      row.name.toLowerCase().includes(query),
  );
  const sorted = sortRows(
    filtered,
    toKnown(SORT_KEYS, params.get("sort")),
    params.get("order") === "asc" ? "asc" : "desc",
  );
  const offset = decodeCursor(params.get("cursor"));
  const next = offset + limit;
  return {
    items: sorted.slice(offset, offset + limit),
    next_cursor: next < sorted.length ? btoa(String(next)) : null,
  };
};

const respond = (build: (request: Request) => JsonBodyType) => async (info: { request: Request }) => {
  const forced = await withControls(info.request);
  return forced ?? HttpResponse.json(build(info.request));
};

const searchOf = (request: Request): URLSearchParams => new URL(request.url).searchParams;

const handWritten: HttpHandler[] = [
  http.get(
    `${ROOT}/auth/me`,
    respond(() => SESSION),
  ),
  http.get(
    `${ROOT}/apps`,
    respond((): Schemas["AppPage"] => ({ items: APPS, next_cursor: null })),
  ),
  http.get(
    `${ROOT}/overview`,
    respond((request) => {
      const params = searchOf(request);
      return buildOverview({
        app: params.get("app"),
        os: params.get("os"),
        from: params.get("from") ?? "2026-11-13",
        to: params.get("to") ?? "2026-12-12",
      });
    }),
  ),
  http.get(
    `${ROOT}/campaigns`,
    respond((request) => listCampaigns(searchOf(request))),
  ),
];

const settingsMock = createSettingsMock();
const accessStore = createAccessStore();
const STEP_UP_WINDOW_MS = 10 * 60_000;

// Access and connection settings keep separate step-up windows; one step-up in dev unlocks both. The bridge is
// registered ahead of the auth handlers because they answer /auth/step-up first.
export const stepUpBridge = http.post(`${ROOT}/auth/step-up`, async ({ request }) => {
  const body = (await request.clone().json()) as Schemas["StepUpRequest"];
  if (body.password === MOCK_PASSWORD || body.totp_code === MOCK_TOTP) {
    settingsMock.grantStepUp();
    accessStore.stepUpUntil = Date.now() + STEP_UP_WINDOW_MS;
  }
  return undefined;
});

export const handlers: HttpHandler[] = [
  stepUpBridge,
  ...createDataHealthHandlers(ROOT),
  ...createAccessMockHandlers(ROOT, accessStore),
  ...settingsMock.handlers,
  ...handWritten,
  ...campaignHandlers,
  ...creativeHandlers,
  ...insightsHandlers,
  ...attributeIntelHandlers,
  ...createMockHandlers(ROOT),
];
