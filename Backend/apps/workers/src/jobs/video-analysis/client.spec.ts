import { AdsManagementVideoAnalysisClient, metaAccountId, type FetchLike } from "./client";

const settings = { baseUrl: "https://am.example.test/", apiKey: "secret-key-123", timeoutMs: 1000 };

function json(body: unknown, status = 202): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function clientWith(fetchImpl: FetchLike) {
  return new AdsManagementVideoAnalysisClient(settings, fetchImpl);
}

describe("AdsManagementVideoAnalysisClient.request", () => {
  it("posts platform, the act_ account and the video id with the API key", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const client = clientWith((url, init) => {
      calls.push({ url, init });
      return Promise.resolve(json({ request_id: "r-1", status: "queued" }));
    });

    const result = await client.request({ adAccountExternalId: "1621579432780647", videoId: "123" });

    expect(result).toEqual({ kind: "answered", requestId: "r-1", status: "queued", reason: null });
    expect(calls[0]?.url).toBe("https://am.example.test/internal/v1/video-analyses");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({
      platform: "META",
      ad_account_external_id: "act_1621579432780647",
      video_id: "123",
    });
    expect(new Headers(calls[0]?.init?.headers).get("x-api-key")).toBe("secret-key-123");
  });

  it("reads a rejection with its reason and no request id", async () => {
    const client = clientWith(() => Promise.resolve(json({ status: "rejected", reason: "unknown_account" })));
    expect(await client.request({ adAccountExternalId: "act_1", videoId: "v" })).toEqual({
      kind: "answered",
      requestId: null,
      status: "rejected",
      reason: "unknown_account",
    });
  });

  it("maps 404, 429, 401 and 5xx without echoing the URL or key", async () => {
    const cases = [
      [404, { kind: "endpoint_missing" }],
      [429, { kind: "rate_limited" }],
      [401, { kind: "unauthorized", httpStatus: 401 }],
      [503, { kind: "unavailable", detail: "HTTP 503" }],
    ] as const;
    for (const [status, expected] of cases) {
      const client = clientWith(() => Promise.resolve(json({}, status)));
      expect(await client.request({ adAccountExternalId: "act_1", videoId: "v" })).toEqual(expected);
    }
    const failing = clientWith(() =>
      Promise.reject(new TypeError("fetch failed https://am.example.test secret-key-123")),
    );
    const result = await failing.request({ adAccountExternalId: "act_1", videoId: "v" });
    expect(result).toEqual({ kind: "unavailable", detail: "network error: TypeError" });
  });

  it("treats a body outside the contract as unavailable", async () => {
    const client = clientWith(() => Promise.resolve(json({ status: "thinking" })));
    expect(await client.request({ adAccountExternalId: "act_1", videoId: "v" })).toMatchObject({ kind: "unavailable" });
  });
});

describe("AdsManagementVideoAnalysisClient.status", () => {
  it("gets the request by id and reads the facts status", async () => {
    let seen = "";
    const client = clientWith((url) => {
      seen = url;
      return Promise.resolve(
        json({ status: "done", video_facts_status: "failed", video_facts_error: "not_permitted", asset_id: null }, 200),
      );
    });
    expect(await client.status("r/1")).toEqual({
      kind: "answered",
      status: "done",
      videoFactsStatus: "failed",
      videoFactsError: "not_permitted",
      reason: null,
    });
    expect(seen).toBe("https://am.example.test/internal/v1/video-analyses/r%2F1");
  });

  it("reports an unknown request as not_found", async () => {
    const client = clientWith(() => Promise.resolve(json({}, 404)));
    expect(await client.status("r-1")).toEqual({ kind: "not_found" });
  });
});

describe("metaAccountId", () => {
  it("adds act_ only when it is missing", () => {
    expect(metaAccountId("123")).toBe("act_123");
    expect(metaAccountId("act_123")).toBe("act_123");
  });
});
