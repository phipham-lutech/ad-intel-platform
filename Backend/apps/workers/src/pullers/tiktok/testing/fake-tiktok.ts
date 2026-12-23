import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { FetchLike } from "@adintel/platform-clients";

export interface FakeCall {
  path: string;
  query: URLSearchParams;
  token: string | null;
}

export interface FakeReply {
  body: unknown;
  status?: number;
  headers?: Record<string, string>;
}

export type FakeRoute = (call: FakeCall) => FakeReply;

const API_PREFIX = "/open_api/v1.3/";

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf8")) as unknown;
}

export function success(data: unknown): FakeReply {
  return { body: { code: 0, message: "OK", request_id: "202612130500000000", data } };
}

export function tiktokError(code: number, message: string): FakeReply {
  return { body: { code, message, request_id: "202612130500000000" } };
}

export function httpStatus(status: number, headers: Record<string, string> = {}): FakeReply {
  return { body: { message: "upstream" }, status, headers };
}

// Serves one prepared response body per `page` query parameter, like a paginated TikTok list endpoint.
export function paged(bodies: readonly unknown[]): FakeRoute {
  return (call) => {
    const page = Number(call.query.get("page") ?? "1");
    return { body: bodies[page - 1] ?? { code: 0, message: "OK", data: { list: [] } } };
  };
}

// The route of the campaign level delivery report. A test that does not give it gets an empty report.
export const CAMPAIGN_REPORT = "report/integrated/get/#campaign";

export function fakeTiktok(routes: Readonly<Record<string, FakeRoute>>): { fetch: FetchLike; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    const parsed = new URL(url);
    const path = parsed.pathname.startsWith(API_PREFIX) ? parsed.pathname.slice(API_PREFIX.length) : parsed.pathname;
    const headers = new Headers(init?.headers);
    const call: FakeCall = { path, query: parsed.searchParams, token: headers.get("Access-Token") };
    calls.push(call);
    const campaignLevel = parsed.searchParams.get("data_level") === "AUCTION_CAMPAIGN";
    const known: Readonly<Record<string, FakeRoute>> = { [CAMPAIGN_REPORT]: () => success({ list: [] }), ...routes };
    const key = campaignLevel ? CAMPAIGN_REPORT : path;
    const route = Object.hasOwn(known, key) ? known[key] : undefined;
    if (!route) {
      return Promise.resolve(new Response(JSON.stringify({ message: `no fake route for ${path}` }), { status: 500 }));
    }
    const reply = route(call);
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { "Content-Type": "application/json", ...reply.headers },
      }),
    );
  };
  return { fetch: fetchImpl, calls };
}
