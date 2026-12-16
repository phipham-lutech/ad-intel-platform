import { delay, http, HttpResponse } from "msw";

import { API_BASE_PATH } from "../../../api/client";

import { buildCountryReport } from "./countries";
import { buildDailyReport } from "./daily";
import { buildCampaignDetail, findCampaign } from "./detail";
import { createRecommendation, decideRecommendation } from "./recommendations";

import type { Schemas } from "../../../api/client";
import type { HttpHandler } from "msw";

const ROOT = `*${API_BASE_PATH}`;
const MAX_DELAY_MS = 3000;

const errorBody = (code: string): Schemas["ErrorResponse"] => ({ code, params: {} });

const controls = async (request: Request): Promise<Response | null> => {
  const wait = Number(request.headers.get("x-mock-delay"));
  if (Number.isFinite(wait) && wait > 0) await delay(Math.min(wait, MAX_DELAY_MS));
  if (request.headers.has("x-mock-error")) {
    return HttpResponse.json(errorBody("MOCK_FORCED_ERROR"), { status: 500 });
  }
  if (request.headers.has("x-mock-unavailable")) {
    return HttpResponse.json(errorBody("AI_UNAVAILABLE"), { status: 503 });
  }
  return null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export const campaignHandlers: HttpHandler[] = [
  http.get(`${ROOT}/campaigns/:id/daily`, async ({ request, params }) => {
    const forced = await controls(request);
    if (forced) return forced;
    const row = findCampaign(String(params["id"]));
    if (row === undefined) return HttpResponse.json(errorBody("CAMPAIGN_NOT_FOUND"), { status: 404 });
    const url = new URL(request.url);
    return HttpResponse.json(buildDailyReport(row, url.searchParams.get("from"), url.searchParams.get("to")));
  }),
  http.get(`${ROOT}/campaigns/:id/countries`, async ({ request, params }) => {
    const forced = await controls(request);
    if (forced) return forced;
    const row = findCampaign(String(params["id"]));
    if (row === undefined) return HttpResponse.json(errorBody("CAMPAIGN_NOT_FOUND"), { status: 404 });
    const url = new URL(request.url);
    return HttpResponse.json(buildCountryReport(row, url.searchParams.get("from"), url.searchParams.get("to")));
  }),
  http.get(`${ROOT}/campaigns/:id`, async ({ request, params }) => {
    const forced = await controls(request);
    if (forced) return forced;
    const row = findCampaign(String(params["id"]));
    if (row === undefined) return HttpResponse.json(errorBody("CAMPAIGN_NOT_FOUND"), { status: 404 });
    return HttpResponse.json(buildCampaignDetail(row));
  }),
  http.post(`${ROOT}/recommendations`, async ({ request }) => {
    const forced = await controls(request);
    if (forced) return forced;
    const body: unknown = await request.json();
    const evaluationId = isRecord(body) && typeof body["evaluation_id"] === "string" ? body["evaluation_id"] : "";
    const created = createRecommendation(evaluationId);
    if (created === null) return HttpResponse.json(errorBody("EVALUATION_NOT_FOUND"), { status: 404 });
    return HttpResponse.json(created, { status: 201 });
  }),
  http.patch(`${ROOT}/recommendations/:id`, async ({ request, params }) => {
    const body: unknown = await request.json();
    const status = isRecord(body) ? body["status"] : undefined;
    if (status !== "accepted" && status !== "rejected") {
      return HttpResponse.json(errorBody("VALIDATION_FAILED"), { status: 400 });
    }
    const decided = decideRecommendation(String(params["id"]), status);
    if (decided === null) return HttpResponse.json(errorBody("RECOMMENDATION_NOT_FOUND"), { status: 404 });
    return HttpResponse.json(decided);
  }),
];
