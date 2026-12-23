import { IngestRaw } from "./contract";
import { IngestPipeline, type IngestInput, type UnchangedPull } from "./ingest-pipeline";
import { IngestPublisher } from "./ingest-publisher";
import { RawStore, rawObjectKey } from "./raw-store";
import { MemoryDigestIndex, MemoryObjectStore } from "./testing/memory-stores";
import { connectTestRedis, describeRedis, uniqueName } from "./testing/redis-test-kit";

import type { Redis } from "ioredis";

function input(payload: string, overrides: Partial<IngestInput> = {}): IngestInput {
  return {
    source: "meta",
    accountId: "act_1234567890",
    kind: "delivery",
    reportingDate: "2026-12-12",
    hours: [22, 23],
    hourlyUnavailable: false,
    fxProvisional: false,
    payload,
    ...overrides,
  };
}

describeRedis("IngestPipeline", () => {
  let redis: Redis;

  beforeAll(() => {
    redis = connectTestRedis();
  });

  afterAll(() => {
    redis.disconnect();
  });

  function build(options: { publisher?: IngestPublisher } = {}) {
    const stream = uniqueName("ingest.raw.test");
    const objects = new MemoryObjectStore();
    const publisher = options.publisher ?? new IngestPublisher(redis, stream);
    const checked: UnchangedPull[] = [];
    const pipeline = new IngestPipeline(
      new RawStore(objects, new MemoryDigestIndex()),
      publisher,
      () => new Date("2026-12-12T17:10:00.000Z"),
      {
        unchanged: (pull) => {
          checked.push(pull);
          return Promise.resolve();
        },
      },
    );
    return { stream, objects, pipeline, checked };
  }

  it("stores the payload on R2 and publishes a contract-valid ingest.raw message", async () => {
    const { stream, objects, pipeline } = build();
    const result = await pipeline.ingest(input('{"rows":[1,2,3]}'));
    expect(result.status).toBe("published");
    const entries = await redis.xrange(stream, "-", "+");
    expect(entries).toHaveLength(1);
    const message = IngestRaw.parse(JSON.parse(entries[0]?.[1][1] ?? "null"));
    expect(message).toMatchObject({
      schema_version: 1,
      source: "meta",
      account_id: "act_1234567890",
      kind: "delivery",
      reporting_date: "2026-12-12",
      hours: [22, 23],
      hourly_unavailable: false,
      fx_provisional: false,
      fetched_at: "2026-12-12T17:10:00.000Z",
    });
    expect(message.r2_key).toBe(
      rawObjectKey(
        { source: "meta", accountId: "act_1234567890", reportingDate: "2026-12-12", kind: "delivery" },
        message.sha256,
      ),
    );
    expect(objects.objects.has(message.r2_key)).toBe(true);
    expect(result).toMatchObject({ sha256: message.sha256, r2Key: message.r2_key });
    await redis.del(stream);
  });

  it("does not XADD a second time for a payload with the same sha as last time", async () => {
    const { stream, objects, pipeline } = build();
    const first = await pipeline.ingest(input('{"rows":[1]}'));
    const second = await pipeline.ingest(input('{"rows":[1]}'));
    expect(first.status).toBe("published");
    expect(second.status).toBe("unchanged");
    expect(await redis.xlen(stream)).toBe(1);
    expect(objects.puts).toBe(1);
    await redis.del(stream);
  });

  it("tells the listener when a pull fetched the payload already written, and only then", async () => {
    const { stream, pipeline, checked } = build();
    const first = await pipeline.ingest(input('{"rows":[1]}'));
    expect(checked).toHaveLength(0);
    await pipeline.ingest(input('{"rows":[1]}', { fetchedAt: new Date("2026-12-12T17:25:00.000Z") }));
    expect(checked).toEqual([
      {
        source: "meta",
        accountId: "act_1234567890",
        kind: "delivery",
        reportingDate: "2026-12-12",
        sha256: first.sha256,
        checkedAt: new Date("2026-12-12T17:25:00.000Z"),
      },
    ]);
    await redis.del(stream);
  });

  it("publishes again when the payload changed", async () => {
    const { stream, pipeline } = build();
    await pipeline.ingest(input('{"rows":[1]}'));
    const changed = await pipeline.ingest(input('{"rows":[1,2]}'));
    expect(changed.status).toBe("published");
    expect(await redis.xlen(stream)).toBe(2);
    await redis.del(stream);
  });

  it("publishes a payload again after an earlier attempt failed to XADD", async () => {
    const stream = uniqueName("ingest.raw.test");
    const real = new IngestPublisher(redis, stream);
    let failures = 1;
    const flaky = {
      publish: (message: IngestRaw): Promise<string> => {
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new Error("redis blip"));
        }
        return real.publish(message);
      },
    } as unknown as IngestPublisher;
    const { pipeline } = build({ publisher: flaky });
    await expect(pipeline.ingest(input('{"rows":[9]}'))).rejects.toThrow("redis blip");
    const retried = await pipeline.ingest(input('{"rows":[9]}'));
    expect(retried.status).toBe("published");
    expect(await redis.xlen(stream)).toBe(1);
    await redis.del(stream);
  });

  it("marks a message fx_provisional and hourly_unavailable when the puller says so", async () => {
    const { stream, pipeline } = build();
    await pipeline.ingest(input('{"day":1}', { hours: [], hourlyUnavailable: true, fxProvisional: true }));
    const entries = await redis.xrange(stream, "-", "+");
    expect(JSON.parse(entries[0]?.[1][1] ?? "null")).toMatchObject({
      hours: [],
      hourly_unavailable: true,
      fx_provisional: true,
    });
    await redis.del(stream);
  });

  it("deduplicates each part of a multi-payload pull separately", async () => {
    const { stream, pipeline } = build();
    await pipeline.ingest(input('{"page":1}', { part: "p1" }));
    await pipeline.ingest(input('{"page":2}', { part: "p2" }));
    expect((await pipeline.ingest(input('{"page":1}', { part: "p1" }))).status).toBe("unchanged");
    expect((await pipeline.ingest(input('{"page":2}', { part: "p2" }))).status).toBe("unchanged");
    expect(await redis.xlen(stream)).toBe(2);
    await redis.del(stream);
  });
});
