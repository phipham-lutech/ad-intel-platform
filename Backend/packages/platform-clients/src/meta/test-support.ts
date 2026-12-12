import type { MetaCredential } from "./credential";

export function fakeCredential(overrides: Partial<MetaCredential> = {}): MetaCredential {
  return { token: "tok", appId: "app-default", appSecret: "fake-cred-secret", ...overrides };
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

export type FetchMock = jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;

export function newFetchMock(): FetchMock {
  return jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>();
}
