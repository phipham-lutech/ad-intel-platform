// Chọn khoá và quyết định trạng thái khoá sau lỗi cho kho key AI (ADR 0016, spec mục 5).
// Hàm thuần: không DB, không mạng. Phần nối DB và gọi provider nằm ở nơi khác; module này chỉ trả lời
// "khoá nào", "đổi trạng thái gì", "có thử lại không".
import type { LlmProvider } from "./types";

export type PoolKeyStatus = "active" | "inactive" | "cooling" | "error";

export interface PoolKey {
  readonly id: string;
  readonly provider: LlmProvider;
  readonly status: PoolKeyStatus;
  readonly cooldownUntil: Date | null;
  readonly rpmLimit: number;
  readonly tpmLimit: number;
  readonly rpdLimit: number;
  // Số lượt trong 60 giây gần nhất.
  readonly minuteRequests: number;
  // Tổng token trong 60 giây gần nhất.
  readonly minuteTokens: number;
  // Số lượt từ 00:00 ngày hiện tại theo múi giờ của provider.
  readonly usedToday: number;
  // Thời điểm lượt gần nhất (ms), dùng để phá hoà.
  readonly lastUsedAtMs: number;
}

// Khoá có dùng được ngay tại `now` không: active, hoặc cooling đã hết hạn.
export function isKeyUsable(key: PoolKey, now: Date): boolean {
  if (key.status === "active") return true;
  return key.status === "cooling" && (key.cooldownUntil === null || key.cooldownUntil.getTime() <= now.getTime());
}

// Lý do khoá không nhận thêm lượt (null = còn chỗ).
export function limitBlock(key: PoolKey, estTokens: number): "rpm" | "tpm" | "rpd" | null {
  if (key.minuteRequests >= key.rpmLimit) return "rpm";
  if (key.minuteTokens + estTokens > key.tpmLimit) return "tpm";
  if (key.usedToday >= key.rpdLimit) return "rpd";
  return null;
}

// Chọn khoá cho một lượt gọi (spec 5.1). Trả null khi không còn khoá nào trong `provider` dùng được.
// `exclude` chứa khoá đã thử trong lượt này. Khoá có tỷ lệ hạn mức ngày còn lại cao nhất thắng;
// hoà thì khoá ít được dùng gần đây hơn thắng.
export function pickPoolKey(
  keys: readonly PoolKey[],
  provider: LlmProvider,
  now: Date,
  exclude: ReadonlySet<string>,
  estTokens: number,
): PoolKey | null {
  let best: PoolKey | null = null;
  let bestRatio = -Infinity;
  for (const key of keys) {
    if (key.provider !== provider || exclude.has(key.id) || !isKeyUsable(key, now)) continue;
    if (limitBlock(key, estTokens) !== null) continue;
    // rpdLimit > 0 (CHECK ở DB) và usedToday < rpdLimit (đã lọc), nên mẫu số luôn dương.
    const ratio = (key.rpdLimit - key.usedToday) / key.rpdLimit;
    if (best === null || ratio > bestRatio || (ratio === bestRatio && key.lastUsedAtMs < best.lastUsedAtMs)) {
      best = key;
      bestRatio = ratio;
    }
  }
  return best;
}

// Loại lỗi đã phân loại từ phản hồi provider, trước khi áp lên khoá.
export type KeyFailureKind = "quota_minute" | "quota_day" | "invalid_key" | "transient" | "model_unavailable" | "other";

export const DEFAULT_MINUTE_COOLDOWN_MS = 60_000;

export interface FailureDecision {
  // Trạng thái mới của khoá; null = giữ nguyên.
  readonly status: "cooling" | "error" | null;
  readonly cooldownUntil: Date | null;
  // Mã lưu vào last_error_code; null khi không ghi mã.
  readonly errorCode: string | null;
  // Thử lại đúng khoá này một lần (chỉ lỗi tạm thời). Caller phải chặn lần thứ hai.
  readonly retrySameKeyOnce: boolean;
  // Chuyển sang khoá khác trong cùng provider (hoặc fallback nếu hết khoá).
  readonly switchKey: boolean;
}

export interface FailureContext {
  readonly now: Date;
  // Thời điểm reset hạn mức ngày kế tiếp, do caller tính theo múi giờ của provider.
  readonly nextDayReset: Date;
  // retry-after từ provider nếu có.
  readonly retryAfterMs?: number;
}

// Quyết định sau lỗi (spec 5.3). Lỗi không do khoá (model, nội dung, schema) giữ nguyên khoá và không đổi khoá.
export function decideAfterFailure(kind: KeyFailureKind, ctx: FailureContext): FailureDecision {
  switch (kind) {
    case "quota_minute": {
      const ms = ctx.retryAfterMs ?? DEFAULT_MINUTE_COOLDOWN_MS;
      return {
        status: "cooling",
        cooldownUntil: new Date(ctx.now.getTime() + ms),
        errorCode: "quota_minute",
        retrySameKeyOnce: false,
        switchKey: true,
      };
    }
    case "quota_day":
      return {
        status: "cooling",
        cooldownUntil: ctx.nextDayReset,
        errorCode: "quota_day",
        retrySameKeyOnce: false,
        switchKey: true,
      };
    case "invalid_key":
      return {
        status: "error",
        cooldownUntil: null,
        errorCode: "invalid_key",
        retrySameKeyOnce: false,
        switchKey: true,
      };
    case "transient":
      return { status: null, cooldownUntil: null, errorCode: "transient", retrySameKeyOnce: true, switchKey: true };
    case "model_unavailable":
      return {
        status: null,
        cooldownUntil: null,
        errorCode: "model_unavailable",
        retrySameKeyOnce: false,
        switchKey: false,
      };
    case "other":
      return { status: null, cooldownUntil: null, errorCode: null, retrySameKeyOnce: false, switchKey: false };
  }
}

// Múi giờ reset hạn mức ngày của từng provider. Gemini theo Pacific (cùng quy ước với feature-intake-portal);
// OpenAI và Claude tạm để UTC cho đến khi xác nhận trong tài liệu của provider (spec mục 12, câu hỏi 4).
export const QUOTA_DAY_ZONE: Readonly<Record<LlmProvider, string>> = {
  gemini: "America/Los_Angeles",
  // Gateway quotas reset on the gateway's clock, which is not documented; UTC until confirmed.
  gemini_gateway: "UTC",
  openai: "UTC",
  anthropic: "UTC",
};

export function wallClockMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const pick = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(pick("year"), pick("month") - 1, pick("day"), pick("hour"), pick("minute"), pick("second"));
}

// Thời điểm 00:00 ngày kế tiếp theo giờ của `timeZone` (xử lý lệch giờ DST bằng một bước hiệu chỉnh).
export function nextMidnightInZone(now: Date, timeZone: string): Date {
  const local = wallClockMs(now, timeZone);
  const d = new Date(local);
  const nextLocalMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  const guess = nextLocalMidnight - (local - now.getTime());
  const offsetAtGuess = wallClockMs(new Date(guess), timeZone) - guess;
  return new Date(nextLocalMidnight - offsetAtGuess);
}

// 00:00 hôm nay theo giờ của `timeZone`.
export function startOfDayInZone(now: Date, timeZone: string): Date {
  const local = wallClockMs(now, timeZone);
  const d = new Date(local);
  const midnightLocal = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const guess = midnightLocal - (local - now.getTime());
  const offsetAtGuess = wallClockMs(new Date(guess), timeZone) - guess;
  return new Date(midnightLocal - offsetAtGuess);
}
