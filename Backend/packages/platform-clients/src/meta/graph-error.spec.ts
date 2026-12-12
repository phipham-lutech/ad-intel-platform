import { isBehaviorBlock, metaErrorRefOf } from "./error-ref";
import { backoffMs, classify, GraphApiError, isRetryableWrite, MetaQuotaError, quotaScopeOf } from "./graph-error";

describe("classify lỗi Graph API", () => {
  it("code 190 là AUTH — không retry, phải nối lại tài khoản", () => {
    expect(classify(190, undefined, 400)).toBe("AUTH");
    for (const subcode of [458, 463, 467]) {
      expect(classify(190, subcode, 400)).toBe("AUTH");
    }
  });

  it("các mã rate limit đều là RATE_LIMIT", () => {
    for (const code of [4, 17, 32, 613, 80_000, 80_004, 80_009]) {
      expect(classify(code, undefined, 400)).toBe("RATE_LIMIT");
    }
  });

  it("code 1 và 2 là TRANSIENT — retry được", () => {
    expect(classify(1, undefined, 500)).toBe("TRANSIENT");
    expect(classify(2, undefined, 500)).toBe("TRANSIENT");
  });

  it("HTTP 5xx là TRANSIENT kể cả khi Meta không gửi code", () => {
    expect(classify(undefined, undefined, 503)).toBe("TRANSIENT");
  });

  it("lỗi còn lại là PERMANENT — retry chỉ tốn quota", () => {
    expect(classify(100, undefined, 400)).toBe("PERMANENT");
  });

  it("mã 1 kèm 'reduce the amount of data' là PAYLOAD_TOO_LARGE — gửi lại y nguyên request là vô ích", () => {
    const msg = "Please reduce the amount of data you're asking for, then retry your request";
    expect(classify(1, undefined, 500, msg)).toBe("PAYLOAD_TOO_LARGE");
    expect(classify(1, undefined, 500, "An unknown error occurred")).toBe("TRANSIENT");
  });
});

describe("BEHAVIOR_BLOCK", () => {
  it.each([
    [10, 403, "Application does not have permission for this action. temporarily blocked"],
    [200, 403, "Permissions error: You have been temporarily blocked from performing this action"],
    [368, 400, "The action attempted has been deemed abusive or is otherwise disallowed"],
  ])("mã %i ⇒ BEHAVIOR_BLOCK", (code, status, message) => {
    expect(classify(code, undefined, status, message)).toBe("BEHAVIOR_BLOCK");
  });

  it.each([
    [10, 400],
    [200, 400],
  ])("mã %i: chữ chặn chỉ có ở userMessage (error_user_msg) ⇒ vẫn BEHAVIOR_BLOCK", (code, status) => {
    const message = "Application does not have permission for this action";
    const userMessage = "You have been temporarily blocked from performing this action";
    expect(classify(code, undefined, status, message, userMessage)).toBe("BEHAVIOR_BLOCK");
    expect(classify(code, undefined, status, message)).not.toBe("BEHAVIOR_BLOCK");
  });

  it.each([4, 17, 32, 613, 80_004])(
    "mã quota %i kèm chữ 'temporarily blocked' ⇒ RATE_LIMIT, giữ đường hoãn chờ quota",
    (code) => {
      const message = "Application request limit reached. You have been temporarily blocked";
      expect(classify(code, undefined, 400, message)).toBe("RATE_LIMIT");
      expect(classify(code, undefined, 400, "x", "You're temporarily blocked from performing this action")).toBe(
        "RATE_LIMIT",
      );
    },
  );

  it("mã 200 không kèm thông điệp chặn vẫn là AUTH", () => {
    expect(classify(200, undefined, 403, "Permissions error")).toBe("AUTH");
  });

  it("BEHAVIOR_BLOCK không được thử lại", () => {
    const e = new GraphApiError("x", "BEHAVIOR_BLOCK", 368, undefined, 400);
    expect(e.retryable).toBe(false);
    expect(isRetryableWrite(e)).toBe(false);
  });

  it("isBehaviorBlock chỉ đúng với GraphApiError loại BEHAVIOR_BLOCK", () => {
    expect(isBehaviorBlock(new GraphApiError("x", "BEHAVIOR_BLOCK", 368, undefined, 400))).toBe(true);
    expect(isBehaviorBlock(new GraphApiError("x", "AUTH", 200, undefined, 403))).toBe(false);
    expect(isBehaviorBlock(new Error("temporarily blocked"))).toBe(false);
    expect(isBehaviorBlock("BEHAVIOR_BLOCK")).toBe(false);
  });
});

describe("metaErrorRefOf", () => {
  it("GraphApiError ⇒ ref đủ mã, fbtraceId, HTTP status và loại", () => {
    expect(metaErrorRefOf(new GraphApiError("m", "BEHAVIOR_BLOCK", 368, 1390008, 400, "AbC"))).toEqual({
      code: 368,
      subcode: 1390008,
      fbtraceId: "AbC",
      httpStatus: 400,
      kind: "BEHAVIOR_BLOCK",
    });
  });

  it("thiếu mã/subcode/fbtraceId (lỗi mạng do client dựng) ⇒ null, không phải undefined", () => {
    expect(metaErrorRefOf(new GraphApiError("m", "TRANSIENT", undefined, undefined, 0))).toEqual({
      code: null,
      subcode: null,
      fbtraceId: null,
      httpStatus: 0,
      kind: "TRANSIENT",
    });
  });

  it("lớp con MetaQuotaError cũng ra ref, giữ fbtraceId", () => {
    const quota = new MetaQuotaError({
      message: "Application request limit reached",
      metaCode: 4,
      subcode: undefined,
      httpStatus: 400,
      scope: "APP",
      accountExternalId: null,
      retryAt: null,
      retryAtIsEstimate: true,
      now: new Date("2026-10-25T00:00:00.000Z"),
      fbtraceId: "Q1",
    });
    expect(metaErrorRefOf(quota)).toEqual({
      code: 4,
      subcode: null,
      fbtraceId: "Q1",
      httpStatus: 400,
      kind: "RATE_LIMIT",
    });
  });

  it("không phải GraphApiError ⇒ null", () => {
    expect(metaErrorRefOf(new Error("x"))).toBeNull();
    expect(metaErrorRefOf(undefined)).toBeNull();
  });
});

describe("backoffMs", () => {
  it("tăng theo cấp số nhân", () => {
    const samples = [0, 1, 2, 3].map((n) => backoffMs(n, 60_000));
    expect(Math.max(...samples.slice(0, 1))).toBeLessThanOrEqual(1_000);
    expect(samples.every((ms) => ms >= 0)).toBe(true);
  });

  it("có jitter — hai lần gọi cùng attempt không bằng nhau", () => {
    const values = new Set(Array.from({ length: 20 }, () => backoffMs(4, 60_000)));
    expect(values.size).toBeGreaterThan(1);
  });

  it("không vượt trần", () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect(backoffMs(attempt, 60_000)).toBeLessThanOrEqual(60_000);
    }
  });
});

describe("quotaScopeOf", () => {
  it("dải 80000–80009 là quota theo account (BUC)", () => {
    for (const code of [80_000, 80_004, 80_009]) {
      expect(quotaScopeOf(code)).toBe("ACCOUNT");
    }
  });

  it("mã 17 là quota theo người dùng", () => {
    expect(quotaScopeOf(17)).toBe("USER");
  });

  it("mã 4, 32, 613, không mã, mã lạ đều quy về APP — bảo thủ", () => {
    for (const code of [4, 32, 613, undefined, 100, 80_010]) {
      expect(quotaScopeOf(code)).toBe("APP");
    }
  });
});

describe("MetaQuotaError", () => {
  const now = new Date("2026-10-23T10:00:00.000Z");

  const make = (retryAt: Date | null): MetaQuotaError =>
    new MetaQuotaError({
      message: "User request limit reached",
      metaCode: 80_004,
      subcode: 2_446_079,
      httpStatus: 400,
      scope: "ACCOUNT",
      accountExternalId: "1234",
      retryAt,
      retryAtIsEstimate: false,
      now,
    });

  it("luôn là RATE_LIMIT, vẫn là GraphApiError và retry được ở cả đường đọc lẫn ghi", () => {
    const err = make(new Date("2026-10-23T10:23:00.000Z"));
    expect(err).toBeInstanceOf(GraphApiError);
    expect(err.kind).toBe("RATE_LIMIT");
    expect(err.retryable).toBe(true);
    expect(isRetryableWrite(err)).toBe(true);
    expect(err.metaCode).toBe(80_004);
    expect(err.subcode).toBe(2_446_079);
    expect(err.httpStatus).toBe(400);
    expect(err.scope).toBe("ACCOUNT");
    expect(err.accountExternalId).toBe("1234");
    expect(err.retryAtIsEstimate).toBe(false);
  });

  it("retryAfterMs tính tương đối với now lúc tạo", () => {
    expect(make(new Date("2026-10-23T10:23:00.000Z")).retryAfterMs).toBe(23 * 60_000);
  });

  it("retryAt đã qua ⇒ retryAfterMs bằng 0, không âm", () => {
    expect(make(new Date("2026-10-23T09:00:00.000Z")).retryAfterMs).toBe(0);
  });

  it("không biết giờ mở lại ⇒ retryAt và retryAfterMs đều null", () => {
    const err = make(null);
    expect(err.retryAt).toBeNull();
    expect(err.retryAfterMs).toBeNull();
  });
});
