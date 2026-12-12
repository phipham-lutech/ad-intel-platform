import { http, HttpResponse } from "msw";

import examples from "./examples.gen.json";

import type { MockExample, MockMethod } from "../codegen/generate";
import type { HttpHandler } from "msw";

const MOCK_EXAMPLES = examples as MockExample[];

export function toMswPath(path: string): string {
  return path.replace(/\{([^}]+)\}/g, ":$1");
}

export function findMockExample(method: MockMethod, path: string): MockExample | undefined {
  return MOCK_EXAMPLES.find((example) => example.method === method && example.path === path);
}

export function createMockHandlers(baseUrl: string): HttpHandler[] {
  const root = baseUrl.replace(/\/$/, "");
  return MOCK_EXAMPLES.map(({ method, path, status, body }) =>
    http[method](`${root}${toMswPath(path)}`, () =>
      body === null ? new HttpResponse(null, { status }) : HttpResponse.json(body as object, { status }),
    ),
  );
}
