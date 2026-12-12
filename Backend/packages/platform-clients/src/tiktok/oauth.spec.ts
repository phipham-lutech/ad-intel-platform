import { TiktokPlatformError } from "./errors";
import { toGrantResult } from "./oauth";

const TOKEN = "fixture-access-token-0123456789abcdef";

describe("toGrantResult", () => {
  it("lấy access token và scope, bỏ advertiser_ids (đồng bộ sẽ đọc lại bằng lệnh riêng)", () => {
    const grant = toGrantResult({
      access_token: TOKEN,
      scope: [17000000, 1, 2],
      advertiser_ids: ["7000000000000000101"],
    });

    expect(grant).toEqual({ accessToken: TOKEN, scopes: [17000000, 1, 2] });
  });

  it("thiếu scope ⇒ danh sách rỗng, không làm hỏng việc kết nối", () => {
    expect(toGrantResult({ access_token: TOKEN })).toEqual({ accessToken: TOKEN, scopes: [] });
  });

  it.each([
    undefined,
    null,
    "x",
    {},
    { access_token: "" },
    { access_token: 123 },
    { access_token: TOKEN, scope: "1,2" },
    { access_token: TOKEN, scope: ["1"] },
  ])("dữ liệu sai hình %j ⇒ TIKTOK_UNAVAILABLE", (data) => {
    expect(() => toGrantResult(data)).toThrow(TiktokPlatformError);
    try {
      toGrantResult(data);
    } catch (error) {
      expect(error).toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
    }
  });

  it("lỗi ném ra không chứa access token dù dữ liệu sai hình", () => {
    try {
      toGrantResult({ access_token: TOKEN, scope: "bad" });
      throw new Error("phải ném lỗi");
    } catch (error) {
      expect(String(error)).not.toContain(TOKEN);
      expect(JSON.stringify(error)).not.toContain(TOKEN);
    }
  });
});
