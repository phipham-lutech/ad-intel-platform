import { eventsV1 } from "@adintel/contracts";

import { credentialKeyOf } from "./pull-handler";
import { RedisCohortBatchEvents } from "./redis-events";
import { startAdjustPullers, type AdjustPullers } from "./start";
import { createWorkerRuntime, type WorkerRuntime } from "../../runtime";
import { ANDROID_APP_ID, ANDROID_TOKEN, IOS_APP_ID, IOS_TOKEN } from "./testing/fixtures";
import { MemoryApps, MemoryCredentials, appsListing, reportingFetch, type FetchMock } from "./testing/support";
import { IngestRaw } from "../../runtime/contract";
import { MemoryObjectStore } from "../../runtime/testing/memory-stores";
import { describeRedis, redisUrl, uniqueName, waitFor } from "../../runtime/testing/redis-test-kit";

import type { AdjustTrackedApp } from "./plan";
import type { QueueName } from "../../runtime";
import type { Queue } from "bullmq";

const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

// 02:00 UTC+7 on 2026-12-13.
const AT_TWO = new Date("2026-12-12T19:00:00Z");

interface Harness {
  androidToken: string;
  iosToken: string;
  runtime: WorkerRuntime;
  pullers: AdjustPullers;
  objects: MemoryObjectStore;
  ingestStream: string;
  eventsStream: string;
  credentials: MemoryCredentials;
  fetchMock: FetchMock;
}

// The digest index of the runtime is not scoped by queue prefix, so each harness gets its own app tokens: a run never
// sees the digests another run left in Redis, and the sha dedupe cannot hide a message the test waits for.
function harness(refuseIos = false, cohortMaxWindowDays?: number): Harness {
  const androidToken = uniqueName(ANDROID_TOKEN);
  const iosToken = uniqueName(IOS_TOKEN);
  const apps: AdjustTrackedApp[] = [
    { appId: ANDROID_APP_ID, appToken: androidToken, os: "android" },
    { appId: IOS_APP_ID, appToken: iosToken, os: "ios" },
  ];
  const objects = new MemoryObjectStore();
  const prefix = uniqueName("bull-adjust");
  const ingestStream = uniqueName("ingest.raw.adjust");
  const eventsStream = uniqueName("events.adjust");
  const runtime = createWorkerRuntime({
    source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
    objectStore: objects,
    queuePrefix: prefix,
    streamName: ingestStream,
    backoffBaseMs: 5,
  });
  // Its own API token per harness, so the cached app list of one run never hides the app tokens of the next.
  const credentials = new MemoryCredentials(uniqueName("fixture-adjust-api-token"));
  // With a short D_max the batch reads both apps in one call: refusing iOS fails that call too, then each app is asked
  // for alone.
  const fetchMock = reportingFetch(refuseIos ? { [`${androidToken},${iosToken}`]: 400, [iosToken]: 400 } : {});
  // The pull handler lists the apps the API token can see before it calls a group; both apps are visible.
  const listing = appsListing([androidToken, iosToken]);
  const pullers = startAdjustPullers({
    runtime,
    queuePrefix: prefix,
    apps: new MemoryApps(apps),
    credentials,
    events: new RedisCohortBatchEvents(runtime.redis, eventsStream, () => AT_TWO, { guardPrefix: `${prefix}:emitted` }),
    fetch: (url, init) => (url.includes("/filters_data") ? listing(url, init) : fetchMock(url, init)),
    clock: () => AT_TWO,
    ...(cohortMaxWindowDays === undefined ? {} : { cohortMaxWindowDays }),
  });
  return { androidToken, iosToken, runtime, pullers, objects, ingestStream, eventsStream, credentials, fetchMock };
}

async function finished(queue: Queue, jobId: string): Promise<void> {
  await waitFor(
    async () => {
      const state = await (await queue.getJob(jobId))?.getState();
      return state === "completed" || state === "failed" ? true : undefined;
    },
    { timeoutMs: 20_000 },
  );
}

async function drained(queue: Queue): Promise<void> {
  await waitFor(async () => {
    const counts = await queue.getJobCounts("active", "waiting", "delayed");
    return counts.active === 0 && counts.waiting === 0 && counts.delayed === 0 ? true : undefined;
  });
}

async function messages(runtime: WorkerRuntime, stream: string): Promise<IngestRaw[]> {
  const entries = await runtime.redis.xrange(stream, "-", "+");
  return entries.map(([, fields]) => IngestRaw.parse(JSON.parse(fields[1] ?? "null")));
}

async function cleanup(h: Harness): Promise<void> {
  const digests = await h.runtime.redis.keys(`ingest:sha:adjust:${h.androidToken}:*`);
  digests.push(...(await h.runtime.redis.keys(`ingest:sha:adjust:${h.iosToken}:*`)));
  digests.push(...(await h.runtime.redis.keys(`adjust:refused-app:*:${h.iosToken}`)));
  digests.push(`adjust:visible-apps:${credentialKeyOf(h.credentials.token ?? "")}`);
  await h.runtime.redis.del(h.ingestStream, h.eventsStream, ...digests);
  await h.pullers.close();
  await h.runtime.close();
}

describeRedis("adjust pullers on Redis", () => {
  it("the 02:00 batch pulls T-8..D_max for every app and emits one cohort.batch.completed", async () => {
    const h = harness();
    const queue = h.runtime.queue("cohort-maturity" satisfies QueueName);
    const tick = await queue.add("tick", { queue: "cohort-maturity" });
    await finished(queue, tick.id ?? "");
    await finished(queue, "adjust-cohort-batch-2026-12-13");

    const events = await h.runtime.redis.xrange(h.eventsStream, "-", "+");
    expect(events).toHaveLength(1);
    const event = eventsV1.CohortBatchCompleted.parse(JSON.parse(events[0]?.[1][1] ?? "null"));
    expect(event).toMatchObject({
      batch: "cohort_maturity",
      install_dates: { from: "2026-10-14", to: "2026-12-05" },
      app_ids: [ANDROID_APP_ID, IOS_APP_ID],
    });

    const ingested = await messages(h.runtime, h.ingestStream);
    expect(ingested).toHaveLength(2 * 53);
    expect(new Set(ingested.map((message) => message.kind))).toEqual(new Set(["cohort"]));
    expect(new Set(ingested.map((message) => message.account_id))).toEqual(new Set([h.androidToken, h.iosToken]));
    // 53 install days fill the app-day budget of one call, so each app is read on its own.
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
    await cleanup(h);
  }, 40_000);

  it("a second tick the same day adds neither pulls nor a second event", async () => {
    const h = harness();
    const queue = h.runtime.queue("cohort-maturity");
    const first = await queue.add("tick", { queue: "cohort-maturity" });
    await finished(queue, first.id ?? "");
    await finished(queue, "adjust-cohort-batch-2026-12-13");
    const second = await queue.add("tick", { queue: "cohort-maturity" });
    await finished(queue, second.id ?? "");
    expect((await queue.getJob(second.id ?? ""))?.returnvalue).toEqual({
      status: "skipped",
      reason: "already-planned",
    });
    expect(await h.runtime.redis.xlen(h.eventsStream)).toBe(1);
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
    await cleanup(h);
  }, 40_000);

  it("an app Adjust refuses does not hold the batch back: the event lists the apps that were refreshed", async () => {
    const h = harness(true, 30);
    const queue = h.runtime.queue("cohort-maturity");
    const tick = await queue.add("tick", { queue: "cohort-maturity" });
    await finished(queue, tick.id ?? "");
    await finished(queue, "adjust-cohort-batch-2026-12-13");

    const events = await h.runtime.redis.xrange(h.eventsStream, "-", "+");
    expect(events).toHaveLength(1);
    const event = eventsV1.CohortBatchCompleted.parse(JSON.parse(events[0]?.[1][1] ?? "null"));
    expect(event.app_ids).toEqual([ANDROID_APP_ID]);
    expect(h.fetchMock).toHaveBeenCalledTimes(3);
    await cleanup(h);
  }, 40_000);

  it("the first mmp-today run of an hour reads today, today by country and T-7..T-1 in a call each", async () => {
    const h = harness();
    const queue = h.runtime.queue("mmp-today");
    const tick = await queue.add("tick", { queue: "mmp-today" });
    await finished(queue, tick.id ?? "");
    await drained(queue);

    const ingested = await messages(h.runtime, h.ingestStream);
    const count = (account: string, kind: string): number =>
      ingested.filter((message) => message.account_id === account && message.kind === kind).length;
    expect(count(h.androidToken, "cohort")).toBe(8);
    expect(count(h.androidToken, "active_ad_revenue")).toBe(8);
    expect(count(h.iosToken, "cohort")).toBe(8);
    const country = ingested.filter((message) => message.kind === "cohort_country");
    expect(country.map((message) => message.account_id).sort()).toEqual([h.androidToken, h.iosToken].sort());
    expect(new Set(country.map((message) => message.reporting_date))).toEqual(new Set(["2026-12-13"]));
    expect(ingested).toHaveLength(8 * 4 + 2);
    expect(ingested.some((message) => message.kind === "skan")).toBe(false);
    expect(h.fetchMock).toHaveBeenCalledTimes(3);
    expect(await h.runtime.redis.xlen(h.eventsStream)).toBe(0);
    await cleanup(h);
  }, 40_000);

  it("the hourly mmp-hot run pulls SKAN for iOS and the cohort by country of every app over T-7..T-0", async () => {
    const h = harness();
    const queue = h.runtime.queue("mmp-hot");
    const tick = await queue.add("tick", { queue: "mmp-hot" });
    await finished(queue, tick.id ?? "");
    await drained(queue);

    const ingested = await messages(h.runtime, h.ingestStream);
    const count = (account: string, kind: string): number =>
      ingested.filter((message) => message.account_id === account && message.kind === kind).length;
    expect(count(h.iosToken, "skan")).toBe(8);
    expect(count(h.androidToken, "cohort_country")).toBe(8);
    expect(count(h.iosToken, "cohort_country")).toBe(8);
    expect(ingested).toHaveLength(8 * 3);
    expect(await h.runtime.redis.xlen(h.eventsStream)).toBe(0);
    await cleanup(h);
  }, 40_000);
});
