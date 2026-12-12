import { z } from "zod";

import type { GoogleFailureReason } from "./errors";

// Bảng mã lỗi gốc của Google **chưa đo**, nên file này chưa có hằng mã gốc nào và chỉ map theo nhóm status,
// dựa vào điều chắc chắn:
//
// - Bước lấy token: Google trả 4xx (trừ 408 / 429) nghĩa là nó từ chối cấp token cho khoá này ⇒ `GOOGLE_KEY_REJECTED`.
// - Mọi trường hợp còn lại, kể cả 403 của Google Ads API ⇒ `GOOGLE_UNAVAILABLE` kèm `rawCode` để ghi log.
//   Không đoán `PERMISSION_DENIED` là "MCC không truy cập được": 403 còn là API chưa bật hay developer token.
//   `GOOGLE_MCC_NOT_ACCESSIBLE` do gateway kết luận, không do bảng này: từ kết quả dò (không MCC nào thấy), hoặc từ
//   403/404 của lần đọc cây bằng `login-customer-id` đã lưu — chỗ duy nhất 403 nghĩa là "không còn thấy MCC".
export type GoogleCallPhase = "TOKEN" | "API";

export interface GoogleFailure {
  readonly reason: Extract<GoogleFailureReason, "GOOGLE_KEY_REJECTED" | "GOOGLE_UNAVAILABLE">;
  // Mã gốc để ghi log chẩn đoán; chỉ chuỗi dạng định danh ngắn, không bao giờ chữ tự do của Google.
  readonly rawCode: string | null;
}

const HTTP_REQUEST_TIMEOUT = 408;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_SERVER_ERROR_MIN = 500;

const RAW_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

// Hình lỗi OAuth (`{ error: "invalid_grant" }`) và hình lỗi Google API (`{ error: { status: "..." } }`).
const errorBodySchema = z.object({
  error: z.union([z.string(), z.object({ status: z.string().optional() })]),
});

function rawCodeOf(body: unknown): string | null {
  const parsed = errorBodySchema.safeParse(body);
  if (!parsed.success) return null;
  const candidate = typeof parsed.data.error === "string" ? parsed.data.error : parsed.data.error.status;
  return candidate !== undefined && RAW_CODE_PATTERN.test(candidate) ? candidate : null;
}

function isTokenRefusal(status: number): boolean {
  return (
    status >= HTTP_CLIENT_ERROR_MIN &&
    status < HTTP_SERVER_ERROR_MIN &&
    status !== HTTP_REQUEST_TIMEOUT &&
    status !== HTTP_TOO_MANY_REQUESTS
  );
}

export function googleFailureOf(status: number, body: unknown, phase: GoogleCallPhase): GoogleFailure {
  const rawCode = rawCodeOf(body);
  if (phase === "TOKEN" && isTokenRefusal(status)) return { reason: "GOOGLE_KEY_REJECTED", rawCode };
  return { reason: "GOOGLE_UNAVAILABLE", rawCode };
}
