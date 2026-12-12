import { DomainError } from "../errors";

export const ADJUST_FAILURE_REASONS = [
  "ADJUST_TOKEN_REJECTED",
  "ADJUST_REQUEST_REJECTED",
  "ADJUST_RATE_LIMITED",
  "ADJUST_RESPONSE_INVALID",
  "ADJUST_UNAVAILABLE",
] as const;
export type AdjustFailureReason = (typeof ADJUST_FAILURE_REASONS)[number];

// Câu cố định theo `reason`: không bao giờ chứa chữ của Adjust hay API token.
const MESSAGE_BY_REASON: Readonly<Record<AdjustFailureReason, string>> = {
  ADJUST_TOKEN_REJECTED: "Adjust từ chối API token (sai, hết hạn hoặc không có quyền với app).",
  ADJUST_REQUEST_REJECTED: "Adjust từ chối yêu cầu báo cáo (app token, dimension hoặc metric không hợp lệ).",
  ADJUST_RATE_LIMITED: "Adjust giới hạn tần suất gọi báo cáo.",
  ADJUST_RESPONSE_INVALID: "Adjust trả dữ liệu báo cáo sai hình.",
  ADJUST_UNAVAILABLE: "Adjust không phản hồi hoặc trả lỗi máy chủ.",
};

type AdjustErrorCode = "UNPROCESSABLE" | "UPSTREAM";

const CODE_BY_REASON: Readonly<Record<AdjustFailureReason, AdjustErrorCode>> = {
  ADJUST_TOKEN_REJECTED: "UNPROCESSABLE",
  ADJUST_REQUEST_REJECTED: "UNPROCESSABLE",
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

export function adjustFailureOfStatus(status: number): AdjustFailureReason {
  if (status === 401 || status === 403) return "ADJUST_TOKEN_REJECTED";
  if (status === 400 || status === 404 || status === 422) return "ADJUST_REQUEST_REJECTED";
  if (status === 429) return "ADJUST_RATE_LIMITED";
  return "ADJUST_UNAVAILABLE";
}
