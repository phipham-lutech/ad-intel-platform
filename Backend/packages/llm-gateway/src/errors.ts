import type { LlmProvider, LlmPurpose } from "./types";

export abstract class LlmGatewayError extends Error {
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class LlmBudgetExceededError extends LlmGatewayError {
  readonly code = "AI_BUDGET_EXCEEDED";

  constructor(readonly purpose: LlmPurpose) {
    super(`Ngân sách AI trong ngày của purpose ${purpose} đã hết; không gọi nhà cung cấp.`);
  }
}

export class LlmUnavailableError extends LlmGatewayError {
  readonly code = "AI_UNAVAILABLE";

  constructor(
    readonly purpose: LlmPurpose,
    readonly failures: readonly LlmAttemptFailure[],
  ) {
    super(`AI tạm không khả dụng cho purpose ${purpose} sau ${String(failures.length)} lần thử.`);
  }
}

export class LlmConfigError extends LlmGatewayError {
  readonly code = "AI_CONFIG_INVALID";
}

export const PROVIDER_FAILURE_REASONS = [
  "NETWORK",
  "TIMEOUT",
  "HTTP_4XX",
  "HTTP_5XX",
  "RATE_LIMITED",
  "AUTH_REJECTED",
  "RESPONSE_INVALID",
  "OUTPUT_TRUNCATED",
  "OUTPUT_REFUSED",
  "OUTPUT_NOT_JSON",
  "OUTPUT_SCHEMA_MISMATCH",
] as const;
export type ProviderFailureReason = (typeof PROVIDER_FAILURE_REASONS)[number];

export interface LlmAttemptFailure {
  readonly provider: LlmProvider;
  readonly model: string;
  readonly reason: ProviderFailureReason;
  readonly httpStatus?: number;
}

// Message do ta viết cố định theo reason: không chứa chữ của nhà cung cấp, URL hay API key.
export class LlmProviderError extends LlmGatewayError {
  readonly code = "AI_PROVIDER_FAILED";

  constructor(
    readonly reason: ProviderFailureReason,
    readonly httpStatus?: number,
    readonly inputTokens = 0,
    readonly outputTokens = 0,
  ) {
    super(
      httpStatus === undefined
        ? `Nhà cung cấp AI lỗi: ${reason}`
        : `Nhà cung cấp AI lỗi: ${reason} (HTTP ${String(httpStatus)})`,
    );
  }
}

export function providerReasonOfStatus(status: number): ProviderFailureReason {
  if (status === 401 || status === 403) return "AUTH_REJECTED";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "HTTP_5XX";
  return "HTTP_4XX";
}
