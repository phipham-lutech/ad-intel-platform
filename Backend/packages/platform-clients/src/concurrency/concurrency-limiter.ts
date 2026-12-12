// Hàng đợi đã đủ `maxWaiting` người chờ. Lớp lỗi riêng để người gọi tự dịch sang lỗi của miền mình — `shared` không
// biết ai đang xếp hàng (đăng nhập hay việc khác).
export class ConcurrencyLimitExceededError extends Error {
  constructor(readonly maxWaiting: number) {
    super(`ConcurrencyLimiter: hàng đợi đã đủ ${String(maxWaiting)} người chờ`);
    this.name = "ConcurrencyLimitExceededError";
  }
}

// Semaphore FIFO trong tiến trình: tối đa `limit` tác vụ chạy cùng lúc, tối đa `maxWaiting` tác vụ xếp hàng theo thứ
// tự đến; hàng đã đầy thì từ chối NGAY bằng `ConcurrencyLimitExceededError`. Dành cho việc tốn bộ nhớ theo từng lần
// gọi (scrypt ~128 MiB/lần) — giới hạn cả ĐỈNH đang chạy lẫn ĐỘ DÀI hàng đợi, không giới hạn tần suất. Hàng không trần
// thì một đợt dội làm người cuối hàng chờ hàng chục giây, còn request đang treo thì giữ socket và bộ nhớ.
export class ConcurrencyLimiter {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly limit: number,
    private readonly maxWaiting: number,
  ) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError(`ConcurrencyLimiter: limit phải là số nguyên ≥ 1, nhận ${String(limit)}`);
    }
    if (!Number.isInteger(maxWaiting) || maxWaiting < 0) {
      throw new RangeError(`ConcurrencyLimiter: maxWaiting phải là số nguyên ≥ 0, nhận ${String(maxWaiting)}`);
    }
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    // Bị từ chối ở đây thì chưa giữ suất nào ⇒ không `release`.
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }
    if (this.waiting.length >= this.maxWaiting) {
      return Promise.reject(new ConcurrencyLimitExceededError(this.maxWaiting));
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  // Trao suất thẳng cho người đợi đầu hàng (không giảm `active`) — không ai chen vào giữa được.
  private release(): void {
    const next = this.waiting.shift();
    if (next === undefined) this.active -= 1;
    else next();
  }
}
