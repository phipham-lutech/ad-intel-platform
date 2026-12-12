import { delay, http, HttpResponse } from "msw";

import { APPS, CAMPAIGNS } from "./fixtures";
import { buildOverview } from "./overview";

import type {
  CampaignListResponse,
  CampaignRowDto,
  CampaignSortKey,
  ErrorResponse,
  LabelValue,
  MeResponse,
} from "./contract";

const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 100;
const MAX_DELAY_MS = 3000;
const LABELS: readonly LabelValue[] = ["winner", "candidate", "learning", "fatigued", "underperform"];
const SORT_KEYS: readonly CampaignSortKey[] = ["spend", "installs", "cpi", "roasD7", "linkCtr", "score", "dataTrust"];

const errorBody = (code: string): ErrorResponse => ({ code });

const sortValue = (row: CampaignRowDto, key: CampaignSortKey): number | null => {
  const raw = row[key];
  if (raw === null) return null;
  return typeof raw === "number" ? raw : Number(raw);
};

const sortRows = (rows: CampaignRowDto[], key: CampaignSortKey | null, direction: "asc" | "desc"): CampaignRowDto[] => {
  if (key === null) return rows;
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return (left - right) * factor;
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

export const handlers = [
  http.get("*/api/v1/auth/me", async ({ request }) => {
    const forced = await withControls(request);
    const body: MeResponse = { name: "Trần Minh", role: "operator" };
    return forced ?? HttpResponse.json(body);
  }),

  http.get("*/api/v1/apps", async ({ request }) => {
    const forced = await withControls(request);
    return forced ?? HttpResponse.json({ apps: APPS });
  }),

  http.get("*/api/v1/overview", async ({ request }) => {
    const forced = await withControls(request);
    if (forced) return forced;
    const params = new URL(request.url).searchParams;
    return HttpResponse.json(
      buildOverview({
        app: params.get("app"),
        os: params.get("os"),
        from: params.get("from") ?? "2026-11-13",
        to: params.get("to") ?? "2026-12-12",
      }),
    );
  }),

  http.get("*/api/v1/campaigns", async ({ request }) => {
    const forced = await withControls(request);
    if (forced) return forced;
    const params = new URL(request.url).searchParams;
    const app = params.get("app");
    const os = params.get("os");
    const platform = params.get("platform");
    const label = toKnown(LABELS, params.get("label"));
    const limit = Math.min(Math.max(Number.parseInt(params.get("limit") ?? "", 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);

    const scoped = CAMPAIGNS.filter(
      (row) =>
        (app === null || app === "all" || row.appId === app) &&
        (os === null || os === "all" || row.os === os) &&
        (platform === null || platform === "all" || row.platform === platform),
    );
    const labelCounts = Object.fromEntries(
      LABELS.map((value) => [value, scoped.filter((row) => row.label === value).length]),
    ) as Record<LabelValue, number>;

    const filtered = label === null ? scoped : scoped.filter((row) => row.label === label);
    const sorted = sortRows(
      filtered,
      toKnown(SORT_KEYS, params.get("sort")),
      params.get("dir") === "asc" ? "asc" : "desc",
    );
    const offset = decodeCursor(params.get("cursor"));
    const rows = sorted.slice(offset, offset + limit);
    const next = offset + limit;
    const body: CampaignListResponse = {
      rows,
      total: filtered.length,
      labelCounts,
      nextCursor: next < sorted.length ? btoa(String(next)) : null,
    };
    return HttpResponse.json(body);
  }),
];
