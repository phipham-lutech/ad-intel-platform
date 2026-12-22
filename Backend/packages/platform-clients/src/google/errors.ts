import { DomainError } from "../errors";

export type GoogleFailureReason =
  | "GOOGLE_KEY_INVALID"
  | "GOOGLE_KEY_REJECTED"
  | "GOOGLE_MCC_NOT_ACCESSIBLE"
  | "GOOGLE_MCC_EMPTY"
  | "GOOGLE_RESPONSE_TOO_LARGE"
  | "GOOGLE_UNAVAILABLE";

const MESSAGES: Readonly<Record<GoogleFailureReason, string>> = {
  GOOGLE_KEY_INVALID: "Tệp khoá service account không đúng định dạng.",
  GOOGLE_KEY_REJECTED: "Google từ chối cấp quyền truy cập bằng khoá service account này.",
  GOOGLE_MCC_NOT_ACCESSIBLE:
    "Service account không thấy tài khoản quản lý (MCC) này. Thêm email service account vào MCC.",
  GOOGLE_MCC_EMPTY: "MCC này không có tài khoản quảng cáo nào để theo dõi.",
  GOOGLE_RESPONSE_TOO_LARGE: "Phản hồi của Google Ads vượt trần dung lượng cho phép.",
  GOOGLE_UNAVAILABLE: "Google Ads tạm thời không trả lời được. Thử lại sau.",
};

type GoogleErrorCode = "UNPROCESSABLE" | "UPSTREAM";

const CODE_BY_REASON: Readonly<Record<GoogleFailureReason, GoogleErrorCode>> = {
  GOOGLE_KEY_INVALID: "UNPROCESSABLE",
  GOOGLE_KEY_REJECTED: "UNPROCESSABLE",
  GOOGLE_MCC_NOT_ACCESSIBLE: "UNPROCESSABLE",
  GOOGLE_MCC_EMPTY: "UNPROCESSABLE",
  GOOGLE_RESPONSE_TOO_LARGE: "UPSTREAM",
  GOOGLE_UNAVAILABLE: "UPSTREAM",
};

// Lỗi của kết nối Google đã qua lớp dịch lỗi: chỉ mang `reason` do ta đặt, không bao giờ chữ của Google.
export class GooglePlatformError extends DomainError {
  readonly code: GoogleErrorCode;

  constructor(readonly reason: GoogleFailureReason) {
    super(MESSAGES[reason]);
    this.code = CODE_BY_REASON[reason];
  }
}

export interface ServiceAccountKey {
  readonly clientEmail: string;
  readonly privateKey: string;
  readonly tokenUri: string;
}
