import { TiktokPlatformError, type FetchLike } from "@adintel/platform-clients";

import { DEFAULT_RATE_LIMIT_DELAY_MS, createReader } from "./reader";
import { fakeTiktok, httpStatus, success, tiktokError } from "./testing/fake-tiktok";
import { RateLimitedError } from "../../runtime/pull-processor";

const TOKEN = "demo_access_token";

describe("createReader", () => {
  it("sends the access token in the Access-Token header and returns the unwrapped data", async () => {
    const { fetch, calls } = fakeTiktok({ "ad/get/": () => success({ list: [{ ad_id: "1" }] }) });
    const read = createReader({ fetch }, TOKEN, () => Promise.resolve());
    expect(await read("ad/get/", { advertiser_id: "9900000111001", page: "1" })).toEqual({ list: [{ ad_id: "1" }] });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.token).toBe(TOKEN);
    expect(calls[0]?.query.get("advertiser_id")).toBe("9900000111001");
  });

  it("takes one rate limit token before every request", async () => {
    const { fetch } = fakeTiktok({ "ad/get/": () => success({ list: [] }) });
    let taken = 0;
    const read = createReader({ fetch }, TOKEN, () => {
      taken += 1;
      return Promise.resolve();
    });
    await read("ad/get/", {});
    await read("ad/get/", {});
    expect(taken).toBe(2);
  });

  it("does not send a request when the rate limit token is refused", async () => {
    const { fetch, calls } = fakeTiktok({ "ad/get/": () => success({ list: [] }) });
    const read = createReader({ fetch }, TOKEN, () => Promise.reject(new RateLimitedError(5_000, "bucket")));
    await expect(read("ad/get/", {})).rejects.toBeInstanceOf(RateLimitedError);
    expect(calls).toHaveLength(0);
  });

  it("turns HTTP 429 into a platform rate limit that honours Retry-After seconds", async () => {
    const { fetch } = fakeTiktok({ "ad/get/": () => httpStatus(429, { "Retry-After": "12" }) });
    const read = createReader({ fetch }, TOKEN, () => Promise.resolve());
    const error = await read("ad/get/", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ retryAfterMs: 12_000, origin: "platform" });
  });

  it("uses a default delay for HTTP 429 without a readable Retry-After", async () => {
    const { fetch } = fakeTiktok({ "ad/get/": () => httpStatus(429) });
    const read = createReader({ fetch }, TOKEN, () => Promise.resolve());
    await expect(read("ad/get/", {})).rejects.toMatchObject({ retryAfterMs: DEFAULT_RATE_LIMIT_DELAY_MS });
  });

  it("turns the TikTok rate limit code into a platform rate limit", async () => {
    const { fetch } = fakeTiktok({ "ad/get/": () => tiktokError(40100, "Too many requests") });
    const read = createReader({ fetch }, TOKEN, () => Promise.resolve());
    await expect(read("ad/get/", {})).rejects.toMatchObject({
      retryAfterMs: DEFAULT_RATE_LIMIT_DELAY_MS,
      origin: "platform",
    });
  });

  it("leaves a rejected token as a TikTok platform error for the caller to handle", async () => {
    const { fetch } = fakeTiktok({
      "ad/get/": () => tiktokError(40105, "Access token is incorrect or has been revoked."),
    });
    const read = createReader({ fetch }, TOKEN, () => Promise.resolve());
    await expect(read("ad/get/", {})).rejects.toMatchObject({ reason: "TIKTOK_TOKEN_REJECTED" });
  });

  it("leaves a server error as a retryable TikTok platform error", async () => {
    const { fetch } = fakeTiktok({ "ad/get/": () => httpStatus(502) });
    const read = createReader({ fetch }, TOKEN, () => Promise.resolve());
    const error = await read("ad/get/", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TiktokPlatformError);
    expect(error).toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
  });

  it("keeps concurrent reads independent so one 429 does not poison another read", async () => {
    let calls = 0;
    const { fetch } = fakeTiktok({
      "ad/get/": () => {
        calls += 1;
        return calls === 1 ? httpStatus(429, { "Retry-After": "3" }) : success({ list: [] });
      },
    });
    const read = createReader({ fetch }, TOKEN, () => Promise.resolve());
    const results = await Promise.allSettled([read("ad/get/", {}), read("ad/get/", {})]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  });

  it("gives up on a hung request after the configured timeout", async () => {
    const hung: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const read = createReader({ fetch: hung, timeoutMs: 20 }, TOKEN, () => Promise.resolve());
    await expect(read("ad/get/", {})).rejects.toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
  });

  it("aborts the in-flight request when the job signal fires and rethrows the job's reason", async () => {
    const controller = new AbortController();
    let started = false;
    const hung: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        started = true;
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const read = createReader({ fetch: hung, timeoutMs: 60_000 }, TOKEN, () => Promise.resolve(), controller.signal);
    const pending = read("ad/get/", {});
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toBe(true);
    controller.abort(new Error("lock lost"));
    await expect(pending).rejects.toThrow("lock lost");
  });
});
