import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { loadRuntimeEnv } from "./env";

const valid = {
  REDIS_URL: "redis://localhost:6379",
  R2_ENDPOINT: "http://localhost:4566",
  R2_ACCESS_KEY_ID: "dev-access-key",
  R2_SECRET_ACCESS_KEY: "dev-secret-key",
  R2_BUCKET_RAW: "adintel-raw-dev",
};

describe("loadRuntimeEnv", () => {
  it("reads every R2 setting from the environment", () => {
    const env = loadRuntimeEnv({ ...valid, R2_ENDPOINT: "https://abc123.r2.cloudflarestorage.com", R2_REGION: "auto" });
    expect(env.R2_ENDPOINT).toBe("https://abc123.r2.cloudflarestorage.com");
    expect(env.R2_BUCKET_RAW).toBe("adintel-raw-dev");
    expect(env.R2_ACCESS_KEY_ID).toBe("dev-access-key");
    expect(env.R2_SECRET_ACCESS_KEY).toBe("dev-secret-key");
  });

  it("defaults the region to us-east-1, which both R2 and the emulator accept", () => {
    expect(loadRuntimeEnv(valid).R2_REGION).toBe("us-east-1");
  });

  it("gives backfill a 20% share of the token bucket unless configured", () => {
    expect(loadRuntimeEnv(valid).BACKFILL_BUCKET_SHARE).toBe(0.2);
    expect(loadRuntimeEnv({ ...valid, BACKFILL_BUCKET_SHARE: "0.35" }).BACKFILL_BUCKET_SHARE).toBe(0.35);
    expect(loadRuntimeEnv({ ...valid, BACKFILL_BUCKET_SHARE: "" }).BACKFILL_BUCKET_SHARE).toBe(0.2);
  });

  it("runs 16 jobs at a time per queue unless WORKER_CONCURRENCY says otherwise", () => {
    expect(loadRuntimeEnv(valid).WORKER_CONCURRENCY).toBe(16);
    expect(loadRuntimeEnv({ ...valid, WORKER_CONCURRENCY: "32" }).WORKER_CONCURRENCY).toBe(32);
    expect(loadRuntimeEnv({ ...valid, WORKER_CONCURRENCY: "" }).WORKER_CONCURRENCY).toBe(16);
  });

  it.each(["0", "-1", "2.5", "257", "abc"])("rejects WORKER_CONCURRENCY=%s", (value) => {
    expect(() => loadRuntimeEnv({ ...valid, WORKER_CONCURRENCY: value })).toThrow(/WORKER_CONCURRENCY/);
  });

  it("holds older pulls back once data-core is behind, with limits that can be tuned", () => {
    const env = loadRuntimeEnv(valid);
    const limits = [env.INGEST_BACKLOG_FRESH, env.INGEST_BACKLOG_YESTERDAY, env.INGEST_BACKLOG_RECENT];
    expect([...limits, env.INGEST_BACKLOG_BULK]).toEqual([1500, 600, 250, 100]);
    expect(loadRuntimeEnv({ ...valid, INGEST_BACKLOG_BULK: "40" }).INGEST_BACKLOG_BULK).toBe(40);
    expect(env.INGEST_GROUP).toBe("data-core");
    expect(() => loadRuntimeEnv({ ...valid, INGEST_BACKLOG_BULK: "0" })).toThrow(/INGEST_BACKLOG_BULK/);
  });

  it("takes the daily Google Ads operations as a number, as unlimited, or as not known", () => {
    expect(loadRuntimeEnv(valid).GOOGLE_ADS_DAILY_OPERATIONS).toBeUndefined();
    const read = (value: string) => loadRuntimeEnv({ ...valid, GOOGLE_ADS_DAILY_OPERATIONS: value });
    expect(read("").GOOGLE_ADS_DAILY_OPERATIONS).toBeUndefined();
    expect(read("15000").GOOGLE_ADS_DAILY_OPERATIONS).toBe(15_000);
    expect(read("unlimited").GOOGLE_ADS_DAILY_OPERATIONS).toBe("unlimited");
    for (const value of ["0", "-1", "2.5", "standard"]) {
      expect(() => read(value)).toThrow(/GOOGLE_ADS_DAILY_OPERATIONS/);
    }
  });

  it.each(["0", "1", "-0.2", "abc"])("rejects BACKFILL_BUCKET_SHARE=%s", (value) => {
    expect(() => loadRuntimeEnv({ ...valid, BACKFILL_BUCKET_SHARE: value })).toThrow(/BACKFILL_BUCKET_SHARE/);
  });

  it.each(["REDIS_URL", "R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_RAW"])(
    "rejects a missing %s instead of falling back to a hardcoded value",
    (name) => {
      const source = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== name));
      expect(() => loadRuntimeEnv(source)).toThrow(new RegExp(name));
    },
  );

  it("rejects an endpoint that is not a URL", () => {
    expect(() => loadRuntimeEnv({ ...valid, R2_ENDPOINT: "not a url" })).toThrow(/R2_ENDPOINT/);
  });
});

describe("runtime sources", () => {
  const sources = readdirSync(__dirname)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".spec.ts"))
    .map((name) => ({ name, text: readFileSync(join(__dirname, name), "utf8") }));

  it("finds the runtime source files", () => {
    expect(sources.length).toBeGreaterThan(1);
  });

  it.each([/cloudflarestorage\.com/, /amazonaws\.com/, /localhost:\d+/, /127\.0\.0\.1/])(
    "does not hardcode an endpoint matching %s",
    (pattern) => {
      for (const source of sources) {
        expect({ file: source.name, hit: pattern.test(source.text) }).toEqual({ file: source.name, hit: false });
      }
    },
  );
});
