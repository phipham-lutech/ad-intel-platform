import { googleFailureOf } from "./error-acl";

describe("googleFailureOf", () => {
  describe("bước lấy token", () => {
    it.each([400, 401, 403, 404])("HTTP %i là khoá bị từ chối", (status) => {
      expect(googleFailureOf(status, { error: "invalid_grant" }, "TOKEN").reason).toBe("GOOGLE_KEY_REJECTED");
    });

    it.each([408, 429, 500, 502, 503])("HTTP %i là tạm thời không dùng được", (status) => {
      expect(googleFailureOf(status, null, "TOKEN").reason).toBe("GOOGLE_UNAVAILABLE");
    });
  });

  describe("bước gọi Google Ads API", () => {
    it.each([400, 401, 403, 404, 429, 500, 503])("HTTP %i là tạm thời không dùng được", (status) => {
      expect(googleFailureOf(status, { error: { status: "PERMISSION_DENIED" } }, "API").reason).toBe(
        "GOOGLE_UNAVAILABLE",
      );
    });
  });

  describe("mã gốc ghi log", () => {
    it("đọc mã OAuth dạng chuỗi", () => {
      expect(googleFailureOf(400, { error: "invalid_grant" }, "TOKEN").rawCode).toBe("invalid_grant");
    });

    it("đọc mã error.status của Google API", () => {
      expect(googleFailureOf(403, { error: { status: "PERMISSION_DENIED" } }, "API").rawCode).toBe("PERMISSION_DENIED");
    });

    it.each([
      ["chữ tự do", { error: { status: "Developer token is not approved for this customer" } }],
      ["thân không phải JSON", null],
      ["thân sai hình", { message: "oops" }],
      ["mã quá dài", { error: "x".repeat(65) }],
      ["mã chứa ký tự lạ", { error: "bad\ncode" }],
    ])("bỏ %s thay vì ghi log", (_label, body) => {
      expect(googleFailureOf(403, body, "API").rawCode).toBeNull();
    });
  });
});
