import { DomainError } from "../errors";

export const TIKTOK_FAILURE_REASONS = [
  "TIKTOK_APP_REJECTED",
  "TIKTOK_AUTH_CODE_REJECTED",
  "TIKTOK_TOKEN_REJECTED",
  "TIKTOK_NO_ADVERTISERS",
  "TIKTOK_UNAVAILABLE",
] as const;
export type TiktokFailureReason = (typeof TIKTOK_FAILURE_REASONS)[number];

// Câu cố định theo `reason`: không bao giờ chứa chữ của TikTok, token hay secret.
const MESSAGE_BY_REASON: Readonly<Record<TiktokFailureReason, string>> = {
  TIKTOK_APP_REJECTED: "TikTok từ chối app id hoặc secret.",
  TIKTOK_AUTH_CODE_REJECTED: "TikTok từ chối mã uỷ quyền (sai, đã dùng hoặc hết hạn).",
  TIKTOK_TOKEN_REJECTED: "TikTok từ chối access token (sai hoặc đã bị thu hồi).",
  TIKTOK_NO_ADVERTISERS: "Token này không thấy advertiser nào trên TikTok.",
  TIKTOK_UNAVAILABLE: "TikTok không phản hồi hoặc trả dữ liệu không dùng được.",
};

type TiktokErrorCode = "UNPROCESSABLE" | "UPSTREAM";

const CODE_BY_REASON: Readonly<Record<TiktokFailureReason, TiktokErrorCode>> = {
  TIKTOK_APP_REJECTED: "UNPROCESSABLE",
  TIKTOK_AUTH_CODE_REJECTED: "UNPROCESSABLE",
  TIKTOK_TOKEN_REJECTED: "UNPROCESSABLE",
  TIKTOK_NO_ADVERTISERS: "UNPROCESSABLE",
  TIKTOK_UNAVAILABLE: "UPSTREAM",
};

export interface TiktokPlatformErrorOptions {
  // Mã số gốc của TikTok, chỉ để log điều tra.
  readonly tiktokCode?: number;
  // Phần mô tả thêm do ta viết (vd tên lỗi mạng); không nhận chữ của TikTok.
  readonly note?: string;
}

// Lỗi từ nền tảng TikTok đã quy về `reason` miền: bốn reason đầu là lỗi người dùng sửa được, `TIKTOK_UNAVAILABLE` là
// lỗi hệ ngoài.
export class TiktokPlatformError extends DomainError {
  readonly code: TiktokErrorCode;
  readonly tiktokCode: number | undefined;

  constructor(
    readonly reason: TiktokFailureReason,
    options: TiktokPlatformErrorOptions = {},
  ) {
    super(options.note === undefined ? MESSAGE_BY_REASON[reason] : `${MESSAGE_BY_REASON[reason]} (${options.note})`);
    this.code = CODE_BY_REASON[reason];
    this.tiktokCode = options.tiktokCode;
  }
}
