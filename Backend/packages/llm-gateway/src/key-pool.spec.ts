import { decideAfterFailure, isKeyUsable, limitBlock, pickPoolKey } from "./key-pool";

import type { PoolKey } from "./key-pool";

const NOW = new Date("2026-12-19T03:00:00.000Z");
const RESET = new Date("2026-12-20T00:00:00.000Z");

function key(overrides: Partial<PoolKey> & Pick<PoolKey, "id">): PoolKey {
  return {
    provider: "gemini",
    status: "active",
    cooldownUntil: null,
    rpmLimit: 10,
    tpmLimit: 100_000,
    rpdLimit: 1000,
    minuteRequests: 0,
    minuteTokens: 0,
    usedToday: 0,
    lastUsedAtMs: 0,
    ...overrides,
  };
}

describe("isKeyUsable", () => {
  it("dùng được khi active", () => {
    expect(isKeyUsable(key({ id: "a" }), NOW)).toBe(true);
  });

  it("cooling chưa hết hạn không dùng được; đã hết hạn thì dùng được", () => {
    const until = new Date(NOW.getTime() + 60_000);
    expect(isKeyUsable(key({ id: "a", status: "cooling", cooldownUntil: until }), NOW)).toBe(false);
    const expired = key({ id: "a", status: "cooling", cooldownUntil: new Date(NOW.getTime() - 1) });
    expect(isKeyUsable(expired, NOW)).toBe(true);
  });

  it("inactive và error không bao giờ dùng được", () => {
    expect(isKeyUsable(key({ id: "a", status: "inactive" }), NOW)).toBe(false);
    expect(isKeyUsable(key({ id: "a", status: "error" }), NOW)).toBe(false);
  });
});

describe("limitBlock", () => {
  it("chặn theo RPM, TPM, RPD đúng thứ tự", () => {
    expect(limitBlock(key({ id: "a", rpmLimit: 2, minuteRequests: 2 }), 1)).toBe("rpm");
    expect(limitBlock(key({ id: "a", tpmLimit: 100, minuteTokens: 90 }), 20)).toBe("tpm");
    expect(limitBlock(key({ id: "a", rpdLimit: 5, usedToday: 5 }), 1)).toBe("rpd");
    expect(limitBlock(key({ id: "a" }), 1)).toBeNull();
  });
});

describe("pickPoolKey", () => {
  it("chọn khoá còn tỷ lệ hạn mức ngày cao nhất trong cùng provider", () => {
    const keys = [
      key({ id: "low", rpdLimit: 100, usedToday: 80 }),
      key({ id: "high", rpdLimit: 100, usedToday: 10 }),
      key({ id: "other-provider", provider: "openai", rpdLimit: 100, usedToday: 0 }),
    ];
    expect(pickPoolKey(keys, "gemini", NOW, new Set(), 1)?.id).toBe("high");
  });

  it("hoà thì chọn khoá dùng gần đây ít hơn", () => {
    const keys = [
      key({ id: "recent", lastUsedAtMs: 500 }),
      key({ id: "older", lastUsedAtMs: 100 }),
    ];
    expect(pickPoolKey(keys, "gemini", NOW, new Set(), 1)?.id).toBe("older");
  });

  it("bỏ qua khoá đã thử, khoá đang nghỉ, và khoá chạm hạn mức", () => {
    const keys = [
      key({ id: "excluded" }),
      key({ id: "cooling", status: "cooling", cooldownUntil: new Date(NOW.getTime() + 1000) }),
      key({ id: "full", rpmLimit: 1, minuteRequests: 1 }),
      key({ id: "ok", usedToday: 1 }),
    ];
    expect(pickPoolKey(keys, "gemini", NOW, new Set(["excluded"]), 1)?.id).toBe("ok");
  });

  it("trả null khi không còn khoá nào dùng được", () => {
    expect(pickPoolKey([key({ id: "a", status: "error" })], "gemini", NOW, new Set(), 1)).toBeNull();
    expect(pickPoolKey([], "gemini", NOW, new Set(), 1)).toBeNull();
  });
});

describe("decideAfterFailure", () => {
  const ctx = { now: NOW, nextDayReset: RESET };

  it("quota theo phút: cooling theo retry-after, mặc định 60 giây, và đổi khoá", () => {
    const d = decideAfterFailure("quota_minute", { ...ctx, retryAfterMs: 15_000 });
    expect(d).toMatchObject({ status: "cooling", errorCode: "quota_minute", switchKey: true, retrySameKeyOnce: false });
    expect(d.cooldownUntil?.getTime()).toBe(NOW.getTime() + 15_000);
    expect(decideAfterFailure("quota_minute", ctx).cooldownUntil?.getTime()).toBe(NOW.getTime() + 60_000);
  });

  it("quota theo ngày: cooling đến reset kế tiếp", () => {
    const d = decideAfterFailure("quota_day", ctx);
    expect(d).toMatchObject({ status: "cooling", errorCode: "quota_day", switchKey: true });
    expect(d.cooldownUntil).toEqual(RESET);
  });

  it("khoá không hợp lệ: chuyển sang error, không cooldown, đổi khoá", () => {
    expect(decideAfterFailure("invalid_key", ctx)).toMatchObject({
      status: "error",
      cooldownUntil: null,
      errorCode: "invalid_key",
      switchKey: true,
    });
  });

  it("lỗi tạm thời: giữ trạng thái, thử lại đúng khoá một lần, rồi đổi khoá", () => {
    expect(decideAfterFailure("transient", ctx)).toMatchObject({
      status: null,
      retrySameKeyOnce: true,
      switchKey: true,
    });
  });

  it("lỗi do model hoặc nội dung: không đổi khoá, không đổi trạng thái", () => {
    expect(decideAfterFailure("model_unavailable", ctx)).toMatchObject({ status: null, switchKey: false });
    expect(decideAfterFailure("other", ctx)).toMatchObject({ status: null, switchKey: false, errorCode: null });
  });
});
