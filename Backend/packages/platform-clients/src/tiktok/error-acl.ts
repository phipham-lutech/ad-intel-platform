import { z } from "zod";

import { type TiktokFailureReason, TiktokPlatformError } from "./errors";

// Mã lỗi gốc của TikTok Marketing API v1.3, đo ngày 26/11/2026 bằng lệnh CHỈ ĐỌC (input sai cố ý; token thật chỉ
// dùng để đọc, mã uỷ quyền thật không đụng tới vì dùng một lần).
//
// TikTok luôn trả HTTP 200; lỗi nằm ở `code` trong body, `code === 0` là thành công.
//
//   40105  "Access token is incorrect or has been revoked."          advertiser/get, advertiser/info: token sai
//   40104  "The access_token is empty."                              advertiser/get: không gửi token
//   40000  "The secret is inconsistent with the app_id's secret ..." advertiser/get: secret sai (token thật)
//   40000  "The app_id is inconsistent with the token's app ..."     advertiser/get: app id sai (token thật)
//   40002  "app_id: ..." / "secret: ..."                             advertiser/get, access_token: app id/secret
//          thiếu hoặc sai dạng
//   40002  "The app_id does not exist or the secret key provided     oauth2/access_token: app id/secret sai
//          is incorrect ..."
//   40002  "The value: the input data is invalid for the associated  oauth2/access_token: auth_code giả
//          parameter." / "auth_code: Missing data ..."
//   40001  "The advertiser N doesn't exist or has been deleted."     advertiser/info: id không tồn tại; MỘT id
//          như vậy làm hỏng CẢ lô (không có dòng nào trả về)
//   40002  "advertiser_ids: maximum number of items is 100"          advertiser/info: lô 101 id (lô 100 id chạy được)
//
// Token được kiểm TRƯỚC app: token giả + secret sai ⇒ 40105. `40002` dùng chung cho app id/secret và mã uỷ quyền
// nên phải đọc message để tách: message nhắc `app_id`/`secret` ⇒ lỗi app, còn lại ⇒ lỗi mã uỷ quyền.
//
// Đo lại ngày 28/11/2026 (oauth2/access_token, app thật của tổ chức + giá trị giả; advertiser/get với token giả):
//
//   40002  "The value: the input data is invalid for the associated  app thật + auth_code giả (3 dạng: chuỗi ngắn,
//          parameter."                                               40 ký tự hex, 40 ký tự hex khác)
//   40002  "The app_id does not exist or the secret key provided     app thật + secret sai; app id giả + secret giả
//          is incorrect. Please check and retry."
//   40002  "app_id: invalid params ... strconv.ParseInt ..."          app id không phải số (message vọng lại input)
//   40105  "Access token is incorrect or has been revoked."          advertiser/get: token giả
//
// Kết quả khớp số đo 26/11. Body lỗi chỉ có `code`, `message`, `request_id`, KHÔNG có key `data`; HTTP vẫn 200.
//
// CHƯA đo: mã uỷ quyền thật đã dùng / hết hạn (đo thì đốt mã), giới hạn tần suất, lỗi 5xx của TikTok. Mã chưa đo
// ⇒ `TIKTOK_UNAVAILABLE`, không đoán. Mã số gốc chỉ đi vào log mức warn (`TiktokPlatformService.guarded`), không
// vào body trả về, để lần sau tra được mã của "mã uỷ quyền đã dùng / hết hạn" mà không phải đốt mã.
const TOKEN_REJECTED_CODES: ReadonlySet<number> = new Set([40104, 40105]);
const APP_PARAMETER_CODES: ReadonlySet<number> = new Set([40000, 40002]);
const GRANT_PARAMETER_CODE = 40002;

const TIKTOK_SUCCESS_CODE = 0;

const MENTIONS_APP = /\b(?:app_id|secret)\b/i;
// Thông điệp đã đo của 40000: token được cấp cho app khác app id đã khai (lỗi nằm ở token, không ở khoá app).
const MENTIONS_TOKEN_APP = /\btoken'?s app\b/i;

const TOKEN_OF_OTHER_APP_NOTE = "token thuộc app khác với app id đã khai";
const GRANT_RETRY_NOTE = "nếu mã uỷ quyền đã dùng hoặc hết hạn, hãy lấy mã mới rồi thử lại";
// Tên tham số ở đầu message 40002 (đã đo dạng `app_id: invalid params ...`). Chỉ lấy TÊN snake_case, không lấy phần
// sau dấu hai chấm vì phần đó có thể vọng lại giá trị ta gửi.
const LEADING_PARAMETER = /^([a-z][a-z0-9_]{0,59})\s*:/;

const envelopeSchema = z.object({
  code: z.number().int(),
  message: z.unknown().optional(),
  data: z.unknown().optional(),
});

function isTokenOfOtherApp(code: number, message: unknown): boolean {
  return code === 40000 && typeof message === "string" && MENTIONS_TOKEN_APP.test(message);
}

// `WRITE` (tạo object) phân loại như `READ`: token bị từ chối và app bị từ chối dùng chung mã. Mã lỗi riêng của lệnh
// ghi (tham số sai, vượt hạn mức) chưa đo nên rơi về `TIKTOK_UNAVAILABLE`; tuyệt đối không dùng `GRANT`, vì ở đó
// `40002` nghĩa là mã uỷ quyền sai.
export type TiktokPhase = "GRANT" | "READ" | "WRITE";

// Quy mã lỗi trong body của TikTok về `reason` miền. `message` của TikTok chỉ được ĐỌC để phân loại, không bao giờ
// đi tiếp: nó có thể vọng lại giá trị ta gửi lên (đã thấy với `app_id` sai dạng).
export function tiktokFailureOf(body: unknown, phase: TiktokPhase): TiktokFailureReason {
  const parsed = envelopeSchema.safeParse(body);
  if (!parsed.success || parsed.data.code === TIKTOK_SUCCESS_CODE) return "TIKTOK_UNAVAILABLE";

  const { code, message } = parsed.data;
  const aboutApp = typeof message === "string" && MENTIONS_APP.test(message);

  if (phase !== "GRANT") {
    if (TOKEN_REJECTED_CODES.has(code) || isTokenOfOtherApp(code, message)) return "TIKTOK_TOKEN_REJECTED";
    if (APP_PARAMETER_CODES.has(code) && aboutApp) return "TIKTOK_APP_REJECTED";
    return "TIKTOK_UNAVAILABLE";
  }

  if (code !== GRANT_PARAMETER_CODE) return "TIKTOK_UNAVAILABLE";
  return aboutApp ? "TIKTOK_APP_REJECTED" : "TIKTOK_AUTH_CODE_REJECTED";
}

// Phần gợi ý do ta viết, không dùng chữ của TikTok. Mã lỗi "mã uỷ quyền đã dùng/hết hạn" chưa đo nên chỉ gợi ý.
function noteOf(
  reason: TiktokFailureReason,
  phase: TiktokPhase,
  envelope: { code: number; message?: unknown },
): { note?: string } {
  if (reason === "TIKTOK_TOKEN_REJECTED" && isTokenOfOtherApp(envelope.code, envelope.message)) {
    return { note: TOKEN_OF_OTHER_APP_NOTE };
  }
  if (reason === "TIKTOK_UNAVAILABLE" && phase === "GRANT") return { note: GRANT_RETRY_NOTE };
  if (reason === "TIKTOK_UNAVAILABLE" && phase === "WRITE" && typeof envelope.message === "string") {
    const parameter = LEADING_PARAMETER.exec(envelope.message)?.[1];
    if (parameter !== undefined) return { note: `TikTok từ chối tham số ${parameter}` };
  }
  return {};
}

// Bóc `data` khỏi body thành công; body lỗi hoặc sai hình ⇒ `TiktokPlatformError`, không mang chữ của TikTok.
export function unwrapTiktokBody(body: unknown, phase: TiktokPhase): unknown {
  const parsed = envelopeSchema.safeParse(body);
  if (!parsed.success) throw new TiktokPlatformError("TIKTOK_UNAVAILABLE");
  if (parsed.data.code === TIKTOK_SUCCESS_CODE) return parsed.data.data;
  const reason = tiktokFailureOf(body, phase);
  throw new TiktokPlatformError(reason, { tiktokCode: parsed.data.code, ...noteOf(reason, phase, parsed.data) });
}
