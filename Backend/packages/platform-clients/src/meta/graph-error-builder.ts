import { z } from "zod";

import { classify, GraphApiError, MetaQuotaError, quotaScopeOf } from "./graph-error";
import { APP_REGAIN_ESTIMATE_MS, type QuotaObservation } from "./quota";
import { parseBucAccounts } from "./quota-usage";

const MS_PER_MINUTE = 60_000;

// Đường dẫn Graph gọi thẳng vào một ad account (`act_123/campaigns`) — nhóm 1 là id không kèm `act_`.
const ACCOUNT_PATH = /^\/*act_(\d+)(?:\/|$)/;

type BucAccount = QuotaObservation["accounts"][number];

// `now + minutes` phút; `null` khi kết quả không phải ngày hợp lệ (số phút Meta báo lớn bất thường): một Invalid Date
// đi vào `MetaQuotaError` thành `retryAfterMs = NaN` — nơi gọi chờ "NaN ms" là không chờ gì cả.
function regainAtFrom(now: Date, minutes: number | null): Date | null {
  if (minutes === null) return null;
  const at = new Date(now.getTime() + minutes * MS_PER_MINUTE);
  return Number.isFinite(at.getTime()) ? at : null;
}

// Account nào bị chặn quota BUC. Đường dẫn `act_<id>` là chắc nhất (Meta từ chối đúng account đang gọi); không có thì
// lấy từ header BUC — account có giờ mở lại xa nhất, rồi tới account dùng nhiều nhất. Id luôn không kèm `act_`, cùng
// dạng với khoá header đã bỏ tiền tố (`parseBucAccounts`), để kho ghi và đọc cùng một khoá.
function blockedAccountOf(path: string, accounts: readonly BucAccount[]): BucAccount | null {
  const fromPath = ACCOUNT_PATH.exec(path)?.[1];
  if (fromPath !== undefined) {
    const reported = accounts.find((account) => account.accountExternalId === fromPath);
    return reported ?? { accountExternalId: fromPath, usagePercent: 0, regainMinutes: null };
  }
  let picked: BucAccount | null = null;
  for (const account of accounts) {
    const regain = account.regainMinutes ?? -1;
    const pickedRegain = picked?.regainMinutes ?? -1;
    if (
      picked === null ||
      regain > pickedRegain ||
      (regain === pickedRegain && account.usagePercent > picked.usagePercent)
    ) {
      picked = account;
    }
  }
  return picked;
}

const errorBodySchema = z.object({
  error: z.object({
    message: z.string().optional(),
    type: z.string().optional(),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
    fbtrace_id: z.string().optional(),
    // Meta để mô tả cụ thể ở đây, còn `message` thường chỉ là "Invalid parameter" chung chung.
    error_user_title: z.string().optional(),
    error_user_msg: z.string().optional(),
  }),
});

export function buildGraphError(body: unknown, response: Response, path: string, now: Date): GraphApiError {
  const status = response.status;
  const parsed = errorBodySchema.safeParse(body);
  const error = parsed.success ? parsed.data.error : undefined;
  // Chữ "temporarily blocked" có thể chỉ nằm ở `error_user_title`/`error_user_msg` — `classify` phải thấy cả hai.
  const userMessage = [error?.error_user_title, error?.error_user_msg]
    .filter((text): text is string => text !== undefined)
    .join(" — ");
  const kind = classify(error?.code, error?.error_subcode, status, error?.message, userMessage);
  // Chỉ lấy message của Meta + fbtrace_id; không nối URL vào (URL chứa token).
  const trace = error?.fbtrace_id === undefined ? "" : ` (fbtrace_id=${error.fbtrace_id})`;
  const detail = error?.error_user_msg === undefined ? "" : ` — ${error.error_user_msg}`;
  const message = `Graph API ${String(status)}: ${error?.message ?? "lỗi không rõ"}${detail}${trace}`;
  const metaMessage = error?.message === undefined ? null : `${error.message}${detail}`;
  const fbtraceId = error?.fbtrace_id ?? null;
  if (kind !== "RATE_LIMIT") {
    return new GraphApiError(message, kind, error?.code, error?.error_subcode, status, fbtraceId, metaMessage);
  }

  // Giờ mở lại: ACCOUNT lấy số phút Meta báo trong BUC cho đúng account bị chặn, không có số thì không biết (`null`).
  // APP/USER LUÔN ước lượng một cửa sổ: Meta không báo giờ mở lại cho quota app, còn số trong BUC đo theo từng account.
  const scope = quotaScopeOf(error?.code);
  const base = {
    message,
    metaCode: error?.code,
    subcode: error?.error_subcode,
    httpStatus: status,
    fbtraceId,
    metaMessage,
    scope,
    now,
  };
  if (scope !== "ACCOUNT") {
    const retryAt = new Date(now.getTime() + APP_REGAIN_ESTIMATE_MS);
    return new MetaQuotaError({ ...base, accountExternalId: null, retryAt, retryAtIsEstimate: true });
  }
  const account = blockedAccountOf(path, parseBucAccounts(response.headers.get("x-business-use-case-usage")));
  return new MetaQuotaError({
    ...base,
    accountExternalId: account?.accountExternalId ?? null,
    retryAt: regainAtFrom(now, account?.regainMinutes ?? null),
    retryAtIsEstimate: false,
  });
}
