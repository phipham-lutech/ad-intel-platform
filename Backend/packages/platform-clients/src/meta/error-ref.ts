import { z } from "zod";

import { GraphApiError } from "./graph-error";

// Loại lỗi Meta — nguồn duy nhất của bộ giá trị (`GraphErrorKind` là alias của kiểu này); nơi khác lưu và đọc lại nó.
// `BEHAVIOR_BLOCK` = Meta tạm chặn ghi theo hành vi: mã 368, hoặc thông điệp "temporarily blocked" khi mã không thuộc
// nhóm quota (mã quota luôn là `RATE_LIMIT` — `graph-error.ts`).
export const META_ERROR_KINDS = [
  "AUTH",
  "RATE_LIMIT",
  "TRANSIENT",
  "PERMANENT",
  "PAYLOAD_TOO_LARGE",
  "BEHAVIOR_BLOCK",
] as const;

export type MetaErrorKind = (typeof META_ERROR_KINDS)[number];

// Bản ghi có cấu trúc của một lỗi Meta, để gửi Meta khi cần hỗ trợ — **không** phải dữ liệu nghiệp vụ, không
// quyết định gì ngoài việc hiển thị. Thông điệp lỗi vẫn lưu riêng dạng chuỗi đã che (`maskGraphError`).
// `fbtraceId` lưu nguyên: nó là mã truy vết của Meta, không chứa bí mật. `null` ở `code`/`subcode`/`fbtraceId`
// khi lỗi không đến từ Meta (lỗi mạng, timeout — `httpStatus` lúc đó là 0).
export const metaErrorRefSchema = z.object({
  code: z.number().int().nullable(),
  subcode: z.number().int().nullable(),
  fbtraceId: z.string().nullable(),
  httpStatus: z.number().int().nonnegative(),
  kind: z.enum(META_ERROR_KINDS),
});

export type MetaErrorRef = z.infer<typeof metaErrorRefSchema>;

// Đọc lại từ jsonb. Sai hình (hàng cũ chưa có field, dữ liệu hỏng, `kind` của bản sau) ⇒ `null` để nơi gọi bỏ
// riêng field này — không được làm vỡ cả hàng chỉ vì phần phụ để tra cứu.
export function parseMetaErrorRef(value: unknown): MetaErrorRef | null {
  const parsed = metaErrorRefSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// Đúng năm field của ref, dựng tường minh — không spread lỗi: ref đi nguyên vào jsonb, field thừa của lớp con
// (vd `MetaQuotaError.accountExternalId`) không được lọt theo. `undefined` đổi thành `null` vì jsonb bỏ `undefined`.
export function metaErrorRefOf(error: unknown): MetaErrorRef | null {
  if (!(error instanceof GraphApiError)) return null;
  return {
    code: error.metaCode ?? null,
    subcode: error.subcode ?? null,
    fbtraceId: error.fbtraceId,
    httpStatus: error.httpStatus,
    kind: error.kind,
  };
}

// Meta tạm chặn ghi theo hành vi — nơi gọi dùng để dừng ghi thay vì hỏng từng object.
export function isBehaviorBlock(error: unknown): boolean {
  return error instanceof GraphApiError && error.kind === "BEHAVIOR_BLOCK";
}

export interface MetaErrorDetail {
  readonly ref: MetaErrorRef;
  readonly message: string;
}

// Chi tiết Meta đi kèm một lỗi miền. `message` là câu thô của Meta (`metaMessage`), không phải `error.message` mang
// tiền tố "Graph API" và fbtrace_id cho log; chỉ rơi về nó khi lỗi không có câu thô.
export function metaDetailOf(error: GraphApiError): MetaErrorDetail {
  const ref = metaErrorRefOf(error);
  if (ref === null) throw new TypeError("metaDetailOf nhận lỗi không phải GraphApiError");
  return { ref, message: error.metaMessage ?? error.message };
}
