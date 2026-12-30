import { AnalyticsReadCache } from "./analytics-read.cache";

const TTL_MS = 30_000;

describe("AnalyticsReadCache", () => {
  let cache: AnalyticsReadCache;

  beforeEach(() => {
    jest.useFakeTimers();
    cache = new AnalyticsReadCache();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("reads once within the lifetime and again after it", async () => {
    const read = jest.fn(() => Promise.resolve("rows"));
    await cache.load("list", { app_ids: ["a"] }, read);
    jest.advanceTimersByTime(TTL_MS - 1);
    await expect(cache.load("list", { app_ids: ["a"] }, read)).resolves.toBe("rows");
    expect(read).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    await cache.load("list", { app_ids: ["a"] }, read);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps endpoints and queries apart", async () => {
    await cache.load("list", { app_ids: ["a"] }, () => Promise.resolve(1));
    await expect(cache.load("list", { app_ids: ["b"] }, () => Promise.resolve(2))).resolves.toBe(2);
    await expect(cache.load("summary", { app_ids: ["a"] }, () => Promise.resolve(3))).resolves.toBe(3);
  });

  it("does not keep a failure", async () => {
    await expect(cache.load("list", {}, () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    await expect(cache.load("list", {}, () => Promise.resolve("rows"))).resolves.toBe("rows");
  });

  it("does not serve a read that began before a clear, and its late failure drops nothing newer", async () => {
    let fail: (error: Error) => void = () => undefined;
    const old = cache.load("list", {}, () => new Promise<string>((_resolve, reject) => (fail = reject)));
    cache.clear();
    const read = jest.fn(() => Promise.resolve("new"));
    await expect(cache.load("list", {}, read)).resolves.toBe("new");
    fail(new Error("late"));
    await expect(old).rejects.toThrow("late");
    await expect(cache.load("list", {}, read)).resolves.toBe("new");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("drops the oldest entry once it holds 200", async () => {
    const read = jest.fn((page: number) => Promise.resolve(page));
    for (let page = 0; page <= 200; page += 1) await cache.load("list", { page }, () => read(page));
    await cache.load("list", { page: 1 }, () => read(1));
    expect(read).toHaveBeenCalledTimes(201);
    await cache.load("list", { page: 0 }, () => read(0));
    expect(read).toHaveBeenCalledTimes(202);
  });
});
