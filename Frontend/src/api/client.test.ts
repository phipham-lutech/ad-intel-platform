import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, expectTypeOf, it } from "vitest";

import { ApiError, CSRF_HEADER, createApiClient, readCsrfCookie, toApiError } from "./client";
import { createMockHandlers, findMockExample } from "./mocks/handlers";

import type { components } from "./schema";

const BASE_URL = "http://adintel.test/api/v1";
const server = setupServer(...createMockHandlers(BASE_URL));

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  server.resetHandlers();
  document.cookie = "adintel_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

afterAll(() => {
  server.close();
});

describe("api client over MSW handlers generated from openapi examples", () => {
  it("returns the typed Campaign page from the openapi example", async () => {
    const client = createApiClient({ baseUrl: BASE_URL });
    const { data, error } = await client.GET("/campaigns", {
      params: { query: { from: "2026-11-13", to: "2026-12-12" } },
    });
    expect(error).toBeUndefined();
    expectTypeOf(data).toEqualTypeOf<components["schemas"]["CampaignPage"] | undefined>();
    expect(data).toEqual(findMockExample("get", "/campaigns")?.body);
    expect(data?.items[0]?.roas_d7).toEqual({ value: expect.any(String) as string, pending: false });
    expect(data?.next_cursor).toBeNull();
  });

  it("resolves path parameters", async () => {
    const client = createApiClient({ baseUrl: BASE_URL });
    const { data } = await client.GET("/campaigns/{id}", {
      params: { path: { id: "9b0d1c3e-8f6a-4d2b-b1c4-7e5f3a2d1c0b" } },
    });
    expectTypeOf(data).toEqualTypeOf<components["schemas"]["CampaignDetail"] | undefined>();
    expect(data?.evaluation?.gates.length).toBeGreaterThan(0);
  });

  it("serves an example for every operation in the contract", () => {
    expect(createMockHandlers(BASE_URL).length).toBeGreaterThanOrEqual(50);
  });
});

describe("session cookie and CSRF", () => {
  it("sends cookies and no CSRF header on GET", async () => {
    const sent: Request[] = [];
    const recordingFetch = (request: Request): Promise<Response> => {
      sent.push(request.clone());
      return fetch(request);
    };
    const client = createApiClient({ baseUrl: BASE_URL, fetch: recordingFetch });
    await client.GET("/auth/me");
    expect(sent.map((request) => [request.credentials, request.headers.get(CSRF_HEADER)])).toEqual([["include", null]]);
  });

  it("remembers the csrf_token of a Session and sends it on unsafe methods", async () => {
    const csrfHeaders: (string | null)[] = [];
    server.use(
      http.post(`${BASE_URL}/auth/logout`, ({ request }) => {
        csrfHeaders.push(request.headers.get(CSRF_HEADER));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const client = createApiClient({ baseUrl: BASE_URL });
    const { data } = await client.POST("/auth/login", { body: { email: "analyst@lutech.vn", password: "secret" } });
    await client.POST("/auth/logout");
    expect(csrfHeaders).toEqual([data?.csrf_token]);
  });

  it("falls back to the CSRF cookie", async () => {
    document.cookie = "adintel_csrf=from-cookie";
    expect(readCsrfCookie()).toBe("from-cookie");
    let csrf: string | null = null;
    server.use(
      http.patch(`${BASE_URL}/insights/:id`, ({ request }) => {
        csrf = request.headers.get(CSRF_HEADER);
        return HttpResponse.json(findMockExample("patch", "/insights/{id}")?.body as object);
      }),
    );
    const client = createApiClient({ baseUrl: BASE_URL });
    await client.PATCH("/insights/{id}", {
      params: { path: { id: "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21" } },
      body: { status: "confirmed" },
    });
    expect(csrf).toBe("from-cookie");
  });
});

describe("error convention", () => {
  it("exposes { code, params } errors typed as ErrorResponse", async () => {
    server.use(
      http.post(`${BASE_URL}/auth/login`, () =>
        HttpResponse.json({ code: "ACCOUNT_LOCKED", params: { minutes: 15 } }, { status: 423 }),
      ),
    );
    const client = createApiClient({ baseUrl: BASE_URL });
    const { data, error, response } = await client.POST("/auth/login", { body: { email: "a@b.c", password: "x" } });
    expect(data).toBeUndefined();
    expectTypeOf(error).toEqualTypeOf<components["schemas"]["ErrorResponse"] | undefined>();
    const apiError = toApiError(error, response.status);
    expect(apiError).toBeInstanceOf(ApiError);
    expect(apiError).toMatchObject({ code: "ACCOUNT_LOCKED", params: { minutes: 15 }, status: 423 });
  });

  it("maps bodies that break the convention to UNKNOWN_ERROR", () => {
    expect(toApiError("<html>", 502)).toMatchObject({ code: "UNKNOWN_ERROR", params: {}, status: 502 });
  });
});
