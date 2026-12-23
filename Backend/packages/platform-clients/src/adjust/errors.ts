import { DomainError } from "../errors";

export const ADJUST_FAILURE_REASONS = [
  "ADJUST_TOKEN_REJECTED",
  "ADJUST_FORBIDDEN",
  "ADJUST_REQUEST_REJECTED",
  "ADJUST_APP_REFUSED",
  "ADJUST_RATE_LIMITED",
  "ADJUST_RESPONSE_INVALID",
  "ADJUST_UNAVAILABLE",
] as const;
export type AdjustFailureReason = (typeof ADJUST_FAILURE_REASONS)[number];

// Câu cố định theo `reason`: không bao giờ chứa chữ của Adjust hay API token.
const MESSAGE_BY_REASON: Readonly<Record<AdjustFailureReason, string>> = {
  ADJUST_TOKEN_REJECTED: "Adjust từ chối API token (sai, hết hạn hoặc đã bị thu hồi).",
  ADJUST_FORBIDDEN: "Adjust nhận API token nhưng không cho thực hiện yêu cầu này (thiếu quyền với app hoặc báo cáo).",
  ADJUST_REQUEST_REJECTED: "Adjust từ chối yêu cầu báo cáo (app token, dimension hoặc metric không hợp lệ).",
  ADJUST_APP_REFUSED: "Adjust không cho API token đọc app này (app token không tồn tại hoặc thuộc tài khoản khác).",
  ADJUST_RATE_LIMITED: "Adjust giới hạn tần suất gọi báo cáo.",
  ADJUST_RESPONSE_INVALID: "Adjust trả dữ liệu báo cáo sai hình.",
  ADJUST_UNAVAILABLE: "Adjust không phản hồi hoặc trả lỗi máy chủ.",
};

type AdjustErrorCode = "UNPROCESSABLE" | "UPSTREAM";

const CODE_BY_REASON: Readonly<Record<AdjustFailureReason, AdjustErrorCode>> = {
  ADJUST_TOKEN_REJECTED: "UNPROCESSABLE",
  ADJUST_FORBIDDEN: "UNPROCESSABLE",
  ADJUST_REQUEST_REJECTED: "UNPROCESSABLE",
  ADJUST_APP_REFUSED: "UNPROCESSABLE",
  ADJUST_RATE_LIMITED: "UPSTREAM",
  ADJUST_RESPONSE_INVALID: "UPSTREAM",
  ADJUST_UNAVAILABLE: "UPSTREAM",
};

export interface AdjustPlatformErrorOptions {
  readonly httpStatus?: number;
  // Phần mô tả thêm do ta viết (vd tên cột sai hình); không nhận chữ của Adjust.
  readonly note?: string;
}

export class AdjustPlatformError extends DomainError {
  readonly code: AdjustErrorCode;
  readonly httpStatus: number | undefined;

  constructor(
    readonly reason: AdjustFailureReason,
    options: AdjustPlatformErrorOptions = {},
  ) {
    super(options.note === undefined ? MESSAGE_BY_REASON[reason] : `${MESSAGE_BY_REASON[reason]} (${options.note})`);
    this.code = CODE_BY_REASON[reason];
    this.httpStatus = options.httpStatus;
  }
}

// Adjust answers a 400 both for a bad parameter and for an app token the API token cannot read. Only the body tells
// them apart, and the second is about the app, not the request: the caller skips that app instead of failing the job.
const APP_REFUSAL = /Invalid app tokens/i;

// A 401 says the API token itself is not accepted. A 403 says the token was accepted but is not allowed this request:
// the caller decides whether that is about the credential or about the one app it asked for.
export function adjustFailureOfStatus(status: number, body = ""): AdjustFailureReason {
  if (status === 401) return "ADJUST_TOKEN_REJECTED";
  if (status === 403) return "ADJUST_FORBIDDEN";
  if (status === 400 && APP_REFUSAL.test(body)) return "ADJUST_APP_REFUSED";
  if (status === 400 || status === 404 || status === 422) return "ADJUST_REQUEST_REJECTED";
  if (status === 429) return "ADJUST_RATE_LIMITED";
  return "ADJUST_UNAVAILABLE";
}
