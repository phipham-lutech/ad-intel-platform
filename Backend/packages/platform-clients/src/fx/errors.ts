import { DomainError } from "../errors";

export const FX_FAILURE_REASONS = ["FX_SOURCE_INVALID", "FX_SOURCE_UNAVAILABLE", "FX_CURRENCY_NOT_LISTED"] as const;
export type FxFailureReason = (typeof FX_FAILURE_REASONS)[number];

// Câu cố định theo `reason`: không chứa chữ của nguồn tỷ giá.
const MESSAGE_BY_REASON: Readonly<Record<FxFailureReason, string>> = {
  FX_SOURCE_INVALID: "Nguồn tỷ giá trả dữ liệu sai định dạng hoặc giá trị vô lý; không dùng số này.",
  FX_SOURCE_UNAVAILABLE: "Nguồn tỷ giá không phản hồi hoặc trả lỗi máy chủ.",
  FX_CURRENCY_NOT_LISTED: "Nguồn tỷ giá không niêm yết loại tiền này.",
};

// Không dùng mã UNPROCESSABLE: người dùng không sửa được gì ở đây, lỗi nằm ở hệ ngoài.
export class FxSourceError extends DomainError {
  readonly code = "UPSTREAM";

  constructor(
    readonly reason: FxFailureReason,
    note?: string,
  ) {
    super(note === undefined ? MESSAGE_BY_REASON[reason] : `${MESSAGE_BY_REASON[reason]} (${note})`);
  }
}
