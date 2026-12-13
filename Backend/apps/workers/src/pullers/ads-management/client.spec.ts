import { AdsManagementClient, AdsManagementError, type FetchLike } from "./client";
import { creative, jsonResponse, page } from "./testing/fixture";

const settings = {
  baseUrl: "https://ads.example.test/",
  apiKey: "secret-key-123",
  pageSize: 50,
  timeoutMs: 1000,
  maxPagesPerRun: 10,
};

function clientWith(fetchImpl: FetchLike): AdsManagementClient {
  return new AdsManagementClient(settings, fetchImpl);
}

describe("AdsManagementClient", () => {
  it("calls GET /internal/v1/creatives with updated_since, cursor, limit and the API key", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const body = page([creative(1, "2026-12-13T01:00:00Z")], "next-1");
    const client = clientWith((url, init) => {
      calls.push({ url, init });
      return Promise.resolve(jsonResponse(body));
    });
    const result = await client.fetchPage({ updatedSince: "2026-12-13T00:00:00+07:00", cursor: "c1", limit: 50 });
    expect(result).toEqual(body);
    const url = new URL(calls[0]?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://ads.example.test/internal/v1/creatives");
    expect(url.searchParams.get("updated_since")).toBe("2026-12-13T00:00:00+07:00");
    expect(url.searchParams.get("cursor")).toBe("c1");
    expect(url.searchParams.get("limit")).toBe("50");
    expect(new Headers(calls[0]?.init?.headers).get("x-api-key")).toBe("secret-key-123");
    expect(calls[0]?.init?.method).toBe("GET");
  });

  it("omits updated_since and cursor on the first page of a full sync", async () => {
    let seen = "";
    const client = clientWith((url) => {
      seen = url;
      return Promise.resolve(jsonResponse(page([])));
    });
    await client.fetchPage({ updatedSince: null, cursor: null, limit: 10 });
    expect(new URL(seen).search).toBe("?limit=10");
  });

  it("maps 401 and 403 to UNAUTHORIZED and other statuses to UNAVAILABLE", async () => {
    const statuses = [
      [401, "UNAUTHORIZED"],
      [403, "UNAUTHORIZED"],
      [500, "UNAVAILABLE"],
      [503, "UNAVAILABLE"],
      [404, "UNAVAILABLE"],
    ] as const;
    for (const [status, code] of statuses) {
      const client = clientWith(() => Promise.resolve(jsonResponse({}, status)));
      await expect(client.fetchPage({ updatedSince: null, cursor: null, limit: 1 })).rejects.toMatchObject({ code });
    }
  });

  it("releases the response body of a failed request", async () => {
    for (const status of [401, 503]) {
      let cancelled = false;
      const stream = new ReadableStream({
        pull: (controller) => {
          controller.enqueue(new Uint8Array(1));
        },
        cancel: () => {
          cancelled = true;
        },
      });
      const client = clientWith(() => Promise.resolve(new Response(stream, { status })));
      await expect(client.fetchPage({ updatedSince: null, cursor: null, limit: 1 })).rejects.toBeInstanceOf(
        AdsManagementError,
      );
      expect(cancelled).toBe(true);
    }
  });

  it("does not leak the URL or key from a network error", async () => {
    const client = clientWith(() =>
      Promise.reject(new TypeError("fetch failed https://ads.example.test secret-key-123")),
    );
    const error = await client.fetchPage({ updatedSince: null, cursor: null, limit: 1 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdsManagementError);
    expect((error as AdsManagementError).code).toBe("UNAVAILABLE");
    expect((error as AdsManagementError).message).not.toMatch(/secret-key|example\.test/);
  });

  it("rejects a body that violates the contract without echoing its values", async () => {
    const bad = { schema_version: 1, items: [{ asset_id: "leaked-value" }], next_cursor: null };
    const client = clientWith(() => Promise.resolve(jsonResponse(bad)));
    const error = await client.fetchPage({ updatedSince: null, cursor: null, limit: 1 }).catch((e: unknown) => e);
    expect((error as AdsManagementError).code).toBe("INVALID_RESPONSE");
    expect((error as AdsManagementError).message).toMatch(/enrichment-creatives\.v1/);
    expect((error as AdsManagementError).message).not.toMatch(/leaked-value/);
  });

  it("rejects a non-JSON body", async () => {
    const client = clientWith(() => Promise.resolve(new Response("<html>", { status: 200 })));
    await expect(client.fetchPage({ updatedSince: null, cursor: null, limit: 1 })).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("aborts a request that outlives the timeout", async () => {
    const client = new AdsManagementClient(
      { ...settings, timeoutMs: 20 },
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "TimeoutError"));
          });
        }),
    );
    await expect(client.fetchPage({ updatedSince: null, cursor: null, limit: 1 })).rejects.toMatchObject({
      code: "UNAVAILABLE",
    });
  });
});
