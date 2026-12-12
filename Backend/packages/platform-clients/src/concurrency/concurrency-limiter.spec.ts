import { ConcurrencyLimitExceededError, ConcurrencyLimiter } from "./concurrency-limiter";

// Tác vụ chỉ xong khi test gọi `finish(id)` — test biết chính xác ai đang chạy.
function harness(limit: number, maxWaiting = 100) {
  const limiter = new ConcurrencyLimiter(limit, maxWaiting);
  const started: number[] = [];
  const finishers = new Map<number, () => void>();
  let active = 0;
  let peak = 0;
  const run = (id: number): Promise<number> =>
    limiter.run(
      () =>
        new Promise<number>((resolve) => {
          started.push(id);
          active += 1;
          peak = Math.max(peak, active);
          finishers.set(id, () => {
            active -= 1;
            resolve(id);
          });
        }),
    );
  const finish = (id: number): void => finishers.get(id)?.();
  return { run, finish, started, peak: () => peak };
}

// Cho các `then` đang chờ chạy hết trước khi test kiểm tiếp.
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("ConcurrencyLimiter", () => {
  it("không bao giờ chạy quá `limit` tác vụ cùng lúc", async () => {
    const h = harness(2);
    const all = [1, 2, 3, 4, 5].map((id) => h.run(id));
    await flush();
    expect(h.started).toEqual([1, 2]);

    for (const id of [1, 2, 3, 4, 5]) {
      h.finish(id);
      await flush();
    }
    await expect(Promise.all(all)).resolves.toEqual([1, 2, 3, 4, 5]);
    expect(h.peak()).toBe(2);
  });

  it("người đến trước chạy trước (FIFO) — không ai bị bỏ đói khi cả văn phòng đăng nhập cùng lúc", async () => {
    const h = harness(1);
    const all = [1, 2, 3].map((id) => h.run(id));
    await flush();
    h.finish(1);
    await flush();
    h.finish(2);
    await flush();
    h.finish(3);
    await Promise.all(all);
    expect(h.started).toEqual([1, 2, 3]);
  });

  it("tác vụ ném lỗi vẫn nhả suất — một lần băm hỏng không được khoá đăng nhập của cả công ty", async () => {
    const limiter = new ConcurrencyLimiter(1, 0);
    await expect(limiter.run(() => Promise.reject(new Error("hỏng")))).rejects.toThrow("hỏng");
    await expect(limiter.run(() => Promise.resolve("vẫn chạy"))).resolves.toBe("vẫn chạy");
  });

  it.each([0, -1, 1.5, Number.NaN])("limit %p ⇒ RangeError", (limit) => {
    expect(() => new ConcurrencyLimiter(limit, 1)).toThrow(RangeError);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("maxWaiting %p ⇒ RangeError", (maxWaiting) => {
    expect(() => new ConcurrencyLimiter(1, maxWaiting)).toThrow(RangeError);
  });

  describe("trần hàng đợi", () => {
    it("`limit` đang chạy + `maxWaiting` đang chờ ⇒ người kế bị từ chối NGAY, không chen vào hàng", async () => {
      const h = harness(2, 3);
      const accepted = [1, 2, 3, 4, 5].map((id) => h.run(id));
      await expect(h.run(6)).rejects.toBeInstanceOf(ConcurrencyLimitExceededError);
      await flush();
      expect(h.started).toEqual([1, 2]);

      for (const id of [1, 2, 3, 4, 5]) {
        h.finish(id);
        await flush();
      }
      await expect(Promise.all(accepted)).resolves.toEqual([1, 2, 3, 4, 5]);
      expect(h.started).toEqual([1, 2, 3, 4, 5]);
    });

    it("nhả một suất ⇒ hàng có chỗ ⇒ nhận lại", async () => {
      const h = harness(1, 1);
      const first = h.run(1);
      const second = h.run(2);
      await expect(h.run(3)).rejects.toBeInstanceOf(ConcurrencyLimitExceededError);
      await flush();

      h.finish(1);
      await flush();
      const fourth = h.run(4);
      await expect(h.run(5)).rejects.toBeInstanceOf(ConcurrencyLimitExceededError);
      h.finish(2);
      await flush();
      h.finish(4);
      await expect(Promise.all([first, second, fourth])).resolves.toEqual([1, 2, 4]);
      expect(h.started).toEqual([1, 2, 4]);
    });

    it("maxWaiting = 0 ⇒ chỉ đúng `limit` tác vụ được nhận, không ai xếp hàng", async () => {
      const h = harness(2, 0);
      const accepted = [h.run(1), h.run(2)];
      await expect(h.run(3)).rejects.toBeInstanceOf(ConcurrencyLimitExceededError);
      await flush();
      expect(h.started).toEqual([1, 2]);
      h.finish(1);
      h.finish(2);
      await expect(Promise.all(accepted)).resolves.toEqual([1, 2]);
    });
  });
});
