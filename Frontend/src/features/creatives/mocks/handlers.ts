import { http, HttpResponse } from "msw";

import { API_BASE_PATH } from "../../../api/client";

import { windowOf } from "./delivery";
import { createCreativeStore, MockHttpError } from "./store";

import type { Schemas } from "../../../api/client";
import type { CreativeStore } from "./store";
import type { HttpHandler, JsonBodyType } from "msw";

const ROOT = `*${API_BASE_PATH}`;

let store: CreativeStore = createCreativeStore();

export const resetCreativeStore = (): void => {
  store = createCreativeStore();
};

const respond = async (build: () => JsonBodyType | Promise<JsonBodyType>): Promise<Response> => {
  try {
    return HttpResponse.json(await build());
  } catch (error) {
    if (error instanceof MockHttpError) {
      const body: Schemas["ErrorResponse"] = { code: error.code, params: {} };
      return HttpResponse.json(body, { status: error.status });
    }
    throw error;
  }
};

export const creativeHandlers: HttpHandler[] = [
  http.get(`${ROOT}/creatives`, ({ request }) => respond(() => store.list(new URL(request.url).searchParams))),
  http.get(`${ROOT}/creatives/summary`, ({ request }) =>
    respond(() => store.summary(new URL(request.url).searchParams)),
  ),
  http.post(`${ROOT}/creatives/merge`, ({ request }) =>
    respond(async () => store.merge((await request.json()) as Schemas["CreativeMergeRequest"])),
  ),
  http.get(`${ROOT}/creatives/:id`, ({ params, request }) =>
    respond(() => store.get(String(params["id"]), windowOf(new URL(request.url).searchParams))),
  ),
  http.get(`${ROOT}/creatives/:id/daily`, ({ params, request }) =>
    respond(() => store.daily(String(params["id"]), windowOf(new URL(request.url).searchParams))),
  ),
  http.put(`${ROOT}/creatives/:id/attributes`, ({ params, request }) =>
    respond(async () => {
      const body = (await request.json()) as Schemas["CreativeAttributesUpdate"];
      return store.updateAttributes(String(params["id"]), body.attributes);
    }),
  ),
  http.post(`${ROOT}/creatives/:id/split`, ({ params, request }) =>
    respond(async () => {
      const body = (await request.json()) as Schemas["CreativeSplitRequest"];
      return store.split(String(params["id"]), body.platform_media_ids);
    }),
  ),
];
