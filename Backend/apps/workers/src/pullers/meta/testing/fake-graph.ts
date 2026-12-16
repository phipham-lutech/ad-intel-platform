import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { GraphApiClient, type FetchLike, type MetaCredential } from "@adintel/platform-clients";

export type Row = Record<string, unknown>;

export const CREDENTIAL: MetaCredential = { token: "tok_fixture", appId: "9900000001", appSecret: "secret_fixture" };

const FIXTURES = resolve(__dirname, "../../../../../../contracts/fixtures");

export function goldenInsights(): { data: Row[]; paging: Record<string, never> } {
  const text = readFileSync(resolve(FIXTURES, "meta-vnd-delivery-2345/input/meta_insights.json"), "utf8");
  return JSON.parse(text) as { data: Row[]; paging: Record<string, never> };
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    pages.push(items.slice(index, index + size));
  }
  return pages;
}

export interface Call {
  path: string;
  edge: string;
  params: URLSearchParams;
}

export interface FakeGraph {
  fetch: FetchLike;
  calls: Call[];
}

export type EdgeReply = Row[][] | { status: number; body: unknown; headers?: Record<string, string> };

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function pageBody(pages: Row[][], index: number): unknown {
  const last = index >= pages.length - 1;
  return {
    data: pages[index] ?? [],
    paging: last ? {} : { cursors: { after: `cursor_${String(index + 1)}` }, next: "https://graph.example.test/next" },
  };
}

// Serves each edge of the Graph API from a list of pages, following the `after` cursor the way Meta does. An object
// read by id is a `{ status: 200, body: object }` reply.
export function fakeGraph(edges: Record<string, EdgeReply>, onCall: () => void = () => undefined): FakeGraph {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = (url) => {
    const parsed = new URL(url);
    const edge = parsed.pathname.split("/").pop() ?? "";
    calls.push({ path: parsed.pathname, edge, params: parsed.searchParams });
    onCall();
    // A key may name the whole path after the version ("123/adsets") or only its last segment ("adsets").
    const reply = edges[parsed.pathname.split("/").slice(2).join("/")] ?? edges[edge];
    if (reply === undefined) {
      return Promise.resolve(json({ error: { message: `unexpected edge ${edge}`, code: 100 } }, 400));
    }
    if (!Array.isArray(reply)) {
      return Promise.resolve(json(reply.body, reply.status, reply.headers));
    }
    const after = parsed.searchParams.get("after");
    const index = after === null ? 0 : Number(after.replace("cursor_", ""));
    return Promise.resolve(json(pageBody(reply, index)));
  };
  return { fetch: fetchImpl, calls };
}

export function graphClient(graph: FakeGraph): GraphApiClient {
  return new GraphApiClient({ fetch: graph.fetch, options: { maxRetries: 0, baseDelayMs: 0 } });
}
