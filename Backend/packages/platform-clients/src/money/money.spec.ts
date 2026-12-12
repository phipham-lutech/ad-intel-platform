import { minorFromMeta, money } from "./money";

describe("money", () => {
  it("dựng Money từ minor units", () => {
    expect(money(1_050_000, "VND")).toEqual({ amountMinor: 1_050_000, currency: "VND" });
  });

  it("minorFromMeta đọc chuỗi số Meta trả về (đã là minor units)", () => {
    expect(minorFromMeta("250000", "VND")).toEqual({ amountMinor: 250_000, currency: "VND" });
  });

  it("minorFromMeta trả undefined khi Meta không gửi field", () => {
    expect(minorFromMeta(undefined, "VND")).toBeUndefined();
    expect(minorFromMeta(null, "VND")).toBeUndefined();
    expect(minorFromMeta("", "VND")).toBeUndefined();
  });

  it("minorFromMeta trả undefined khi giá trị không phải số nguyên", () => {
    expect(minorFromMeta("abc", "VND")).toBeUndefined();
    expect(minorFromMeta("12.5", "VND")).toBeUndefined();
  });

  it("money từ chối số không nguyên", () => {
    expect(() => money(1.5, "VND")).toThrow(/nguyên/);
  });

  // Sentinel "không giới hạn" của Meta lọt qua `Number.isSafeInteger` (nhỏ hơn MAX_SAFE_INTEGER
  // ~9.7 lần) nên phải chặn riêng — nếu không, `spend_cap` hoá thành giới hạn ≈ 9.2 tỷ.
  it.each([
    ["922337203685477", "biến thể 15 chữ số"],
    ["922337203685478", "sentinel thường gặp ở spend_cap"],
    ["92233720368547758", "biến thể 17 chữ số"],
  ])("minorFromMeta coi sentinel %s là không giới hạn (%s)", (sentinel) => {
    expect(minorFromMeta(sentinel, "USD")).toBeUndefined();
  });

  it("minorFromMeta chặn sentinel cả khi Meta trả dạng number", () => {
    expect(minorFromMeta(922_337_203_685_478, "USD")).toBeUndefined();
  });

  it("minorFromMeta vẫn nhận số tiền lớn nhưng hợp lý", () => {
    // 10 tỷ VND = 1e10 minor: lớn, nhưng còn xa sentinel ⇒ phải giữ nguyên.
    expect(minorFromMeta("10000000000", "VND")).toEqual({ amountMinor: 10_000_000_000, currency: "VND" });
  });
});
