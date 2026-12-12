import { META_ERROR_KINDS, metaErrorRefOf, parseMetaErrorRef } from "./error-ref";
import { GraphApiError } from "./graph-error";

const ok = { code: 368, subcode: 1390008, fbtraceId: "AbC", httpStatus: 400, kind: "BEHAVIOR_BLOCK" };

describe("parseMetaErrorRef", () => {
  it("đọc đúng một bản ghi lỗi Meta hợp lệ", () => {
    expect(parseMetaErrorRef(ok)).toEqual(ok);
  });

  it("nhận code/subcode/fbtraceId null — lỗi mạng hay lỗi do client dựng không có mã Meta", () => {
    const local = { code: null, subcode: null, fbtraceId: null, httpStatus: 0, kind: "TRANSIENT" };
    expect(parseMetaErrorRef(local)).toEqual(local);
  });

  it("nhận đủ mọi kind đã khai", () => {
    for (const kind of META_ERROR_KINDS) {
      expect(parseMetaErrorRef({ ...ok, kind })?.kind).toBe(kind);
    }
  });

  // jsonb cũ hoặc hỏng không được làm vỡ cả hàng đang đọc — trả null để nơi gọi bỏ field.
  it("trả null khi sai hình", () => {
    expect(parseMetaErrorRef(null)).toBeNull();
    expect(parseMetaErrorRef(undefined)).toBeNull();
    expect(parseMetaErrorRef("x")).toBeNull();
    expect(parseMetaErrorRef({ ...ok, kind: "NOPE" })).toBeNull();
    expect(parseMetaErrorRef({ ...ok, httpStatus: -1 })).toBeNull();
    expect(parseMetaErrorRef({ ...ok, httpStatus: 400.5 })).toBeNull();
    expect(parseMetaErrorRef({ ...ok, code: "368" })).toBeNull();
    const missing = { code: ok.code, subcode: ok.subcode, httpStatus: ok.httpStatus, kind: ok.kind };
    expect(parseMetaErrorRef(missing)).toBeNull();
  });
});

describe("metaErrorRefOf", () => {
  it("GraphApiError ⇒ ref đủ mã, fbtraceId, HTTP status và loại", () => {
    expect(metaErrorRefOf(new GraphApiError("m", "BEHAVIOR_BLOCK", 368, 1390008, 400, "AbC"))).toEqual(ok);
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

  it("không phải GraphApiError ⇒ null", () => {
    expect(metaErrorRefOf(new Error("x"))).toBeNull();
    expect(metaErrorRefOf(undefined)).toBeNull();
  });
});
