import { IngestRaw } from "./contract";
import { INGEST_RAW_STREAM, IngestPublisher } from "./ingest-publisher";
import { connectTestRedis, describeRedis, uniqueName } from "./testing/redis-test-kit";

import type { Redis } from "ioredis";

const sha = "3f".repeat(32);

function message(overrides: Record<string, unknown> = {}): IngestRaw {
  return IngestRaw.parse({
    schema_version: 1,
    source: "meta",
    account_id: "act_1234567890",
    kind: "delivery",
    reporting_date: "2026-12-12",
    hours: [22, 23],
    hourly_unavailable: false,
    r2_key: `raw/meta/2026-12-12/act_1234567890_${sha}.json.zst`,
    sha256: sha,
    fetched_at: "2026-12-13T00:10:00+07:00",
    fx_provisional: false,
    ...overrides,
  });
}

describe("INGEST_RAW_STREAM", () => {
  it("is the stream name of spec 8.3", () => {
    expect(INGEST_RAW_STREAM).toBe("ingest.raw");
  });
});

describeRedis("IngestPublisher", () => {
  let redis: Redis;

  beforeAll(() => {
    redis = connectTestRedis();
  });

  afterAll(() => {
    redis.disconnect();
  });

  it("XADDs the message as JSON in the payload field", async () => {
    const stream = uniqueName("ingest.raw.test");
    const publisher = new IngestPublisher(redis, stream);
    const id = await publisher.publish(message());
    const entries = await redis.xrange(stream, "-", "+");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.[0]).toBe(id);
    const fields = entries[0]?.[1] ?? [];
    expect(fields[0]).toBe("payload");
    expect(JSON.parse(fields[1] ?? "null")).toEqual(message());
    await redis.del(stream);
  });

  it("refuses a message that breaks the ingest-raw.v1 contract and writes nothing", async () => {
    const stream = uniqueName("ingest.raw.test");
    const publisher = new IngestPublisher(redis, stream);
    const bad = { ...message(), hours: [24] };
    await expect(publisher.publish(bad)).rejects.toThrow();
    const extra = { ...message(), surprise: true } as unknown as IngestRaw;
    await expect(publisher.publish(extra)).rejects.toThrow();
    expect(await redis.xlen(stream)).toBe(0);
  });
});
