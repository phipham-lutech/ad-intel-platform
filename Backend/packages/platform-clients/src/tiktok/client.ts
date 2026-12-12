import { TIKTOK_REQUEST_TIMEOUT_MS, tiktokApiUrl } from "./config";
import { type TiktokPhase, unwrapTiktokBody } from "./error-acl";
import { TiktokPlatformError } from "./errors";
import { toGrantResult } from "./oauth";

import type { FetchLike } from "../http";
import type { TiktokAppCredentials, TiktokGrantResult } from "./types";

const SAFE_ERROR_NAME = /^[A-Za-z]{1,40}$/;

// Chỉ giữ TÊN lỗi mạng (`TypeError`, `TimeoutError`…). Chữ của lỗi từ `fetch` có thể chứa URL, mà URL đọc dữ liệu mang
// `secret` trên query — không được để nó đi tiếp.
function networkFailure(error: unknown): TiktokPlatformError {
  const name = error instanceof Error && SAFE_ERROR_NAME.test(error.name) ? error.name : "unknown";
  return new TiktokPlatformError("TIKTOK_UNAVAILABLE", { note: `lỗi mạng: ${name}` });
}

// Một lệnh gọi TikTok. TikTok trả HTTP 200 kèm `code ≠ 0` khi lỗi nên `code` trong body mới là câu trả lời; HTTP khác
// 2xx, mạng đứt, quá giờ, body không phải JSON ⇒ `TIKTOK_UNAVAILABLE`.
export async function callTiktok(
  fetchImpl: FetchLike,
  timeoutMs: number,
  url: string,
  init: RequestInit,
  phase: TiktokPhase,
): Promise<unknown> {
  let body: unknown;
  try {
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      throw new TiktokPlatformError("TIKTOK_UNAVAILABLE", { note: `HTTP ${String(response.status)}` });
    }
    body = await response.json();
  } catch (error) {
    throw error instanceof TiktokPlatformError ? error : networkFailure(error);
  }
  return unwrapTiktokBody(body, phase);
}

export function readUrl(path: string, query: Record<string, string>): string {
  return `${tiktokApiUrl(path)}?${new URLSearchParams(query).toString()}`;
}

export interface TiktokClientOptions {
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
}

// Client TikTok chỉ gồm bước OAuth và đọc dữ liệu. Không có method nào ghi object quảng cáo.
export class TiktokClient {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(options: TiktokClientOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? TIKTOK_REQUEST_TIMEOUT_MS;
  }

  // Mã uỷ quyền dùng MỘT lần — gọi đúng một lần, không thử lại dù lỗi gì.
  async exchangeAuthCode(app: TiktokAppCredentials, authCode: string): Promise<TiktokGrantResult> {
    const data = await callTiktok(
      this.fetchImpl,
      this.timeoutMs,
      tiktokApiUrl("oauth2/access_token/"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ app_id: app.appId, secret: app.secret, auth_code: authCode }),
      },
      "GRANT",
    );
    return toGrantResult(data);
  }

  // GET một endpoint đọc, token ở header `Access-Token`; trả `data` đã bóc, chưa validate.
  read(path: string, query: Record<string, string>, accessToken: string): Promise<unknown> {
    return callTiktok(
      this.fetchImpl,
      this.timeoutMs,
      readUrl(path, query),
      { method: "GET", headers: { "Access-Token": accessToken } },
      "READ",
    );
  }
}
