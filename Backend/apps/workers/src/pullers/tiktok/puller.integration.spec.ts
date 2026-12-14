import { zstdDecompressSync } from "node:zlib";

import { createTiktokPullHandler } from "./puller";
import { fakeTiktok, fixture, httpStatus, paged, tiktokError, type FakeRoute } from "./testing/fake-tiktok";
import { MemoryAccounts, MemoryCredentials, MemoryWatermarks } from "./testing/memory-ports";
import { IngestRaw } from "../../runtime/contract";
import { MemoryObjectStore } from "../../runtime/testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "../../runtime/testing/redis-test-kit";
import { createWorkerRuntime, type WorkerRuntime } from "../../runtime/worker-runtime";

import type { CredentialStatus, TiktokAccount } from "./ports";

const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

const reportPages = paged([
  fixture("report-page-1.json"),
  fixture("report-page-2.json"),
  fixture("report-page-3.json"),
]);

describeRedis("tiktok puller on the worker runtime", () => {
  let runtime: WorkerRuntime;
  let objects: MemoryObjectStore;
  let stream: string;
  let advertiser: string;
  let credentials: MemoryCredentials;
  let watermarks: MemoryWatermarks;
  let fetches: number;

  function start(route: FakeRoute, status: CredentialStatus = "active"): void {
    const { fetch } = fakeTiktok({
      "report/integrated/get/": (call) => {
        fetches += 1;
        return route(call);
      },
    });
    const account: TiktokAccount = {
      timezone: "Asia/Ho_Chi_Minh",
      accessToken: "demo_access_token",
      credential: { id: "cred-int", status },
    };
    const handler = createTiktokPullHandler({
      fetch,
      accounts: new MemoryAccounts(new Map([[advertiser, account]])),
      credentials,
      watermarks,
      clock: () => new Date("2026-12-13T05:30:00Z"),
    });
    runtime.startQueueWorker("delivery-stabilize", { pull: { tiktok: handler } });
  }

  async function enqueue(): Promise<string> {
    const job = await runtime
      .queue("delivery-stabilize")
      .add("pull", { platform: "tiktok", accountId: advertiser, date: "2026-12-12", kind: "delivery" });
    await waitFor(async () => {
      const state = await job.getState();
      return state === "completed" || state === "failed" ? state : undefined;
    });
    return await job.getState();
  }

  beforeEach(() => {
    objects = new MemoryObjectStore();
    stream = uniqueName("ingest.raw.test");
    advertiser = `9900000${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;
    credentials = new MemoryCredentials();
    watermarks = new MemoryWatermarks();
    fetches = 0;
    runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: objects,
      queuePrefix: uniqueName("bull-tt"),
      streamName: stream,
      backoffBaseMs: 5,
    });
  });

  afterEach(async () => {
    await runtime.redis.del(stream);
    await runtime.close();
  });

  it("pulls a multi page report into R2 and onto the ingest.raw stream", async () => {
    start(reportPages);
    expect(await enqueue()).toBe("completed");
    expect(fetches).toBe(3);
    const entries = await runtime.redis.xrange(stream, "-", "+");
    expect(entries).toHaveLength(1);
    const message = IngestRaw.parse(JSON.parse(entries[0]?.[1][1] ?? "null"));
    expect(message).toMatchObject({ source: "tiktok", account_id: advertiser, kind: "delivery" });
    const stored = objects.objects.get(message.r2_key);
    const payload = JSON.parse(zstdDecompressSync(stored?.body ?? new Uint8Array()).toString("utf8")) as {
      data: { list: unknown[] };
    };
    expect(payload.data.list).toHaveLength(5);
    expect(watermarks.pending).toHaveLength(1);
  });

  it("flags the credential on a rejected token and completes the job instead of retrying it", async () => {
    start(() => tiktokError(40105, "Access token is incorrect or has been revoked."));
    expect(await enqueue()).toBe("completed");
    expect(fetches).toBe(1);
    expect(credentials.errors).toEqual([{ credentialId: "cred-int", reason: "TIKTOK_TOKEN_REJECTED" }]);
    expect(await runtime.redis.xlen(stream)).toBe(0);
  });

  it("runs nothing for an account whose credential is flagged", async () => {
    start(reportPages, "error");
    expect(await enqueue()).toBe("completed");
    expect(fetches).toBe(0);
    expect(await runtime.redis.xlen(stream)).toBe(0);
  });

  it("delays the job on HTTP 429 without costing an attempt and then completes it", async () => {
    let limited = true;
    start((call) => {
      if (limited) {
        limited = false;
        return httpStatus(429, { "Retry-After": "1" });
      }
      return reportPages(call);
    });
    const job = await runtime
      .queue("delivery-stabilize")
      .add("pull", { platform: "tiktok", accountId: advertiser, date: "2026-12-12", kind: "delivery" });
    await waitFor(async () => ((await job.getState()) === "completed" ? true : undefined), { timeoutMs: 15_000 });
    const finished = await runtime.queue("delivery-stabilize").getJob(job.id ?? "");
    expect(finished?.attemptsMade).toBe(1);
    expect(finished?.data).toMatchObject({ rateLimitDelays: 1 });
    expect(await runtime.redis.xlen(stream)).toBe(1);
    expect(credentials.errors).toEqual([]);
  });
});
