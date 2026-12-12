import { tiktokFailureOf, unwrapTiktokBody } from "./error-acl";
import { TiktokPlatformError } from "./errors";

// Các thông điệp dưới đây là bản ghi lại từ lần đo chỉ-đọc ngày 26/11/2026 (xem comment đầu tiktok-error.acl.ts).
const body = (code: number, message: string) => ({ code, message, request_id: "r" });

describe("tiktokFailureOf — bước READ (đọc advertiser)", () => {
  it.each([
    [40105, "Access token is incorrect or has been revoked."],
    [40104, "The access_token is empty."],
  ])("mã %i ⇒ TIKTOK_TOKEN_REJECTED", (code, message) => {
    expect(tiktokFailureOf(body(code, message), "READ")).toBe("TIKTOK_TOKEN_REJECTED");
  });

  it.each([
    [40000, "The secret is inconsistent with the app_id's secret. Please retry after correcting it."],
    [40002, 'app_id: invalid params function error: "int64" - strconv.ParseInt: parsing "abc": invalid syntax'],
    [40002, "secret: value is required but missing"],
    [40002, "app_id: value is required but missing"],
  ])("mã %i nói về app id / secret ⇒ TIKTOK_APP_REJECTED", (code, message) => {
    expect(tiktokFailureOf(body(code, message), "READ")).toBe("TIKTOK_APP_REJECTED");
  });

  it("40000 báo token thuộc app khác ⇒ TIKTOK_TOKEN_REJECTED, kèm câu nói rõ token của app khác", () => {
    const message = "The app_id is inconsistent with the token's app information. Please retry after correcting it.";
    expect(tiktokFailureOf(body(40000, message), "READ")).toBe("TIKTOK_TOKEN_REJECTED");
    expect(() => unwrapTiktokBody(body(40000, message), "READ")).toThrow(
      "TikTok từ chối access token (sai hoặc đã bị thu hồi). (token thuộc app khác với app id đã khai)",
    );
  });

  it("mã 40002 không nói về app id / secret (lô quá 100 advertiser) ⇒ không đoán, TIKTOK_UNAVAILABLE", () => {
    expect(tiktokFailureOf(body(40002, "advertiser_ids: maximum number of items is 100"), "READ")).toBe(
      "TIKTOK_UNAVAILABLE",
    );
  });

  it("40001 (advertiser không tồn tại hoặc đã xoá) chưa có reason riêng ⇒ TIKTOK_UNAVAILABLE", () => {
    expect(tiktokFailureOf(body(40001, "The advertiser 1 doesn't exist or has been deleted."), "READ")).toBe(
      "TIKTOK_UNAVAILABLE",
    );
  });
});

describe("tiktokFailureOf — bước GRANT (đổi mã uỷ quyền)", () => {
  it("lỗi GRANT không nhận diện ⇒ 502 kèm gợi ý lấy mã mới, không đoán mã số", () => {
    expect(() => unwrapTiktokBody(body(50000, "whatever"), "GRANT")).toThrow(
      "(nếu mã uỷ quyền đã dùng hoặc hết hạn, hãy lấy mã mới rồi thử lại)",
    );
  });

  it("app id hoặc secret sai ⇒ TIKTOK_APP_REJECTED", () => {
    expect(
      tiktokFailureOf(
        body(40002, "The app_id does not exist or the secret key provided is incorrect. Please check and retry."),
        "GRANT",
      ),
    ).toBe("TIKTOK_APP_REJECTED");
    expect(tiktokFailureOf(body(40002, "app_id: Missing data for required field."), "GRANT")).toBe(
      "TIKTOK_APP_REJECTED",
    );
  });

  it.each([
    "The value: the input data is invalid for the associated parameter.",
    "auth_code: Missing data for required field.",
  ])("mã uỷ quyền sai (%s) ⇒ TIKTOK_AUTH_CODE_REJECTED", (message) => {
    expect(tiktokFailureOf(body(40002, message), "GRANT")).toBe("TIKTOK_AUTH_CODE_REJECTED");
  });

  it("mã báo token sai không có nghĩa ở bước GRANT (chưa có token) ⇒ TIKTOK_UNAVAILABLE", () => {
    expect(tiktokFailureOf(body(40105, "Access token is incorrect or has been revoked."), "GRANT")).toBe(
      "TIKTOK_UNAVAILABLE",
    );
  });
});

describe("tiktokFailureOf — mã chưa đo, body hỏng", () => {
  it.each([40100, 50000, 51000, 99999, -1])("mã lạ %i ⇒ TIKTOK_UNAVAILABLE ở cả hai bước", (code) => {
    expect(tiktokFailureOf(body(code, "whatever"), "READ")).toBe("TIKTOK_UNAVAILABLE");
    expect(tiktokFailureOf(body(code, "whatever"), "GRANT")).toBe("TIKTOK_UNAVAILABLE");
  });

  it.each([undefined, null, "x", 7, {}, { code: "40105" }, { code: 0 }])(
    "body không phải lỗi TikTok đọc được (%j) ⇒ TIKTOK_UNAVAILABLE",
    (value) => {
      expect(tiktokFailureOf(value, "READ")).toBe("TIKTOK_UNAVAILABLE");
      expect(tiktokFailureOf(value, "GRANT")).toBe("TIKTOK_UNAVAILABLE");
    },
  );

  it("message không phải chuỗi ⇒ vẫn quy đổi theo mã, không ném", () => {
    expect(tiktokFailureOf({ code: 40105, message: null }, "READ")).toBe("TIKTOK_TOKEN_REJECTED");
  });
});

describe("unwrapTiktokBody", () => {
  it("code 0 ⇒ trả data", () => {
    expect(unwrapTiktokBody({ code: 0, message: "OK", data: { list: [] } }, "READ")).toEqual({ list: [] });
  });

  it("code ≠ 0 ⇒ ném TiktokPlatformError với reason theo bước, mang mã gốc để log", () => {
    const failure = captured(() =>
      unwrapTiktokBody(body(40105, "Access token is incorrect or has been revoked."), "READ"),
    );

    expect(failure).toBeInstanceOf(TiktokPlatformError);
    expect(failure).toMatchObject({ reason: "TIKTOK_TOKEN_REJECTED", tiktokCode: 40105 });
  });

  it("thông điệp TikTok không bao giờ nằm trong lỗi ném ra (có thể vọng lại giá trị gửi lên)", () => {
    const secretish = "very-secret-value-123";
    const failure = captured(() => unwrapTiktokBody(body(40002, `app_id: parsing "${secretish}"`), "GRANT"));

    expect(String(failure)).not.toContain(secretish);
    expect(JSON.stringify(failure)).not.toContain(secretish);
  });

  it.each([undefined, null, "x", [], { message: "OK" }, { code: "0" }])(
    "body sai hình (%j) ⇒ TIKTOK_UNAVAILABLE",
    (value) => {
      expect(captured(() => unwrapTiktokBody(value, "READ"))).toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
    },
  );
});

function captured(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("phải ném lỗi");
}

describe("tiktokFailureOf — bước WRITE (tạo object)", () => {
  it("token bị từ chối và app bị từ chối phân loại như READ", () => {
    expect(tiktokFailureOf(body(40105, "Access token is incorrect or has been revoked."), "WRITE")).toBe(
      "TIKTOK_TOKEN_REJECTED",
    );
    expect(tiktokFailureOf(body(40002, "app_id: Missing data for required field."), "WRITE")).toBe(
      "TIKTOK_APP_REJECTED",
    );
  });

  it("40002 về tham số của lệnh ghi không bị hiểu thành mã uỷ quyền sai", () => {
    expect(tiktokFailureOf(body(40002, "campaign_name: invalid"), "WRITE")).toBe("TIKTOK_UNAVAILABLE");
    expect(tiktokFailureOf(body(40002, "campaign_name: invalid"), "GRANT")).toBe("TIKTOK_AUTH_CODE_REJECTED");
  });

  it("lỗi tham số của lệnh ghi: chỉ tên tham số đi vào câu lỗi, giá trị vọng lại thì không", () => {
    const failure = captured(() => unwrapTiktokBody(body(40002, "budget: value 'ECHOED-VALUE' is too low"), "WRITE"));
    expect(failure).toBeInstanceOf(TiktokPlatformError);
    const { message } = failure as TiktokPlatformError;
    expect(message).toContain("TikTok từ chối tham số budget");
    expect(message).not.toContain("ECHOED-VALUE");

    const plain = captured(() => unwrapTiktokBody(body(40002, "Something went wrong: retry"), "WRITE"));
    expect((plain as TiktokPlatformError).message).not.toContain("tham số");
  });
});

// Body nguyên văn đo ngày 28/11/2026 (chỉ thay `request_id`). Body lỗi KHÔNG có key `data`: schema phải nhận đúng
// hình này, nếu không mọi lỗi thật của TikTok rơi về `TIKTOK_UNAVAILABLE` ("TikTok không phản hồi").
describe("unwrapTiktokBody — body thật đo ngày 28/11/2026", () => {
  const measured = (code: number, message: string) => ({ code, message, request_id: "202611282216" });

  it("app thật + auth_code giả ⇒ 422 TIKTOK_AUTH_CODE_REJECTED, mang mã 40002", () => {
    const failure = captured(() =>
      unwrapTiktokBody(measured(40002, "The value: the input data is invalid for the associated parameter."), "GRANT"),
    );

    expect(failure).toMatchObject({ reason: "TIKTOK_AUTH_CODE_REJECTED", code: "UNPROCESSABLE", tiktokCode: 40002 });
  });

  it("secret sai ⇒ 422 TIKTOK_APP_REJECTED, mang mã 40002", () => {
    const message = "The app_id does not exist or the secret key provided is incorrect. Please check and retry.";
    const failure = captured(() => unwrapTiktokBody(measured(40002, message), "GRANT"));

    expect(failure).toMatchObject({ reason: "TIKTOK_APP_REJECTED", code: "UNPROCESSABLE", tiktokCode: 40002 });
  });

  it("advertiser/get với token giả ⇒ 422 TIKTOK_TOKEN_REJECTED, mang mã 40105", () => {
    const failure = captured(() =>
      unwrapTiktokBody(measured(40105, "Access token is incorrect or has been revoked."), "READ"),
    );

    expect(failure).toMatchObject({ reason: "TIKTOK_TOKEN_REJECTED", code: "UNPROCESSABLE", tiktokCode: 40105 });
  });
});
