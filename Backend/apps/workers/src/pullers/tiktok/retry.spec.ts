import { TiktokPlatformError } from "@adintel/platform-clients";

import { READ_RETRY_DELAYS_MS, withReadRetry } from "./retry";
import { RateLimitedError } from "../../runtime/pull-processor";

const unavailable = (tiktokCode?: number): TiktokPlatformError =>
  new TiktokPlatformError("TIKTOK_UNAVAILABLE", tiktokCode === undefined ? {} : { tiktokCode });

function harness(failures: readonly Error[]) {
  const left = [...failures];
  const slept: number[] = [];
  const warnings: string[] = [];
  let calls = 0;
  const read = withReadRetry(
    () => {
      calls += 1;
      const failure = left.shift();
      return failure ? Promise.reject(failure) : Promise.resolve("data");
    },
    {
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
      warn: (message) => warnings.push(message),
    },
  );
  return { run: () => read("ad/get/", { advertiser_id: "9900000111001" }), slept, warnings, calls: () => calls };
}

describe("withReadRetry", () => {
  it("repeats only the failed read after a dropped connection or a TikTok server error", async () => {
    const h = harness([unavailable(), unavailable(50000)]);
    await expect(h.run()).resolves.toBe("data");
    expect(h.calls()).toBe(3);
    expect(h.slept).toEqual(READ_RETRY_DELAYS_MS.slice(0, 2));
    expect(h.warnings[1]).toContain("code 50000");
  });

  it("gives up with the last error once every delay is used", async () => {
    const h = harness(Array.from({ length: 10 }, () => unavailable(50000)));
    await expect(h.run()).rejects.toMatchObject({ tiktokCode: 50000 });
    expect(h.calls()).toBe(1 + READ_RETRY_DELAYS_MS.length);
    expect(h.warnings.at(-1)).toContain("giving up");
  });

  it.each([
    ["a denied object", unavailable(40001)],
    ["a bad parameter", unavailable(40002)],
    ["a rejected token", new TiktokPlatformError("TIKTOK_TOKEN_REJECTED", { tiktokCode: 40105 })],
    ["a rate limit", new RateLimitedError(1_000)],
  ])("does not repeat %s", async (_name, failure) => {
    const h = harness([failure]);
    await expect(h.run()).rejects.toBe(failure);
    expect(h.calls()).toBe(1);
  });

  it("stops waiting with the job's reason when the job is aborted", async () => {
    const controller = new AbortController();
    const read = withReadRetry(() => Promise.reject(unavailable()), { signal: controller.signal, delaysMs: [60_000] });
    const pending = read("ad/get/", {});
    setImmediate(() => {
      controller.abort(new Error("lock lost"));
    });
    await expect(pending).rejects.toThrow("lock lost");
  });
});
