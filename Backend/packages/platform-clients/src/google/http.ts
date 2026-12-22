import { GOOGLE_REQUEST_TIMEOUT_MS, GOOGLE_RESPONSE_MAX_BYTES } from "./config";
import { type GoogleCallPhase, googleFailureOf } from "./error-acl";
import { GooglePlatformError } from "./errors";

import type { ClientLogger, FetchLike } from "../http";
import type { ReadableStreamReadResult } from "node:stream/web";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// Mã request của Google để người vận hành tra; chỉ nhận chuỗi định danh ngắn, không bao giờ chữ tự do.
export function safeRequestIdOf(value: unknown): string | null {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value) ? value : null;
}

export interface HttpResult {
  readonly status: number;
  readonly ok: boolean;
  // Thân JSON đã parse; `null` khi thân không phải JSON. Chưa validate — nơi gọi tự parse bằng schema.
  readonly body: unknown;
  // Header `request-id` của Google, chỉ khi đúng dạng định danh ngắn; `null` khi vắng.
  readonly requestId: string | null;
}

class ResponseTooLargeError extends Error {
  constructor() {
    super("Phản hồi của Google vượt trần dung lượng");
    this.name = "ResponseTooLargeError";
  }
}

// Đọc thân theo luồng và dừng ngay khi vượt trần — không để một phản hồi khổng lồ nằm hết trong bộ nhớ.
async function readCappedBytes(response: Response): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > GOOGLE_RESPONSE_MAX_BYTES) {
    await response.body?.cancel();
    throw new ResponseTooLargeError();
  }
  const reader = response.body?.getReader();
  if (reader === undefined) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk: ReadableStreamReadResult<Uint8Array> = await reader.read();
    if (chunk.done) return Buffer.concat(chunks);
    const value = chunk.value;
    total += value.byteLength;
    if (total > GOOGLE_RESPONSE_MAX_BYTES) {
      await reader.cancel();
      throw new ResponseTooLargeError();
    }
    chunks.push(value);
  }
}

async function readJsonBody(response: Response): Promise<unknown> {
  const bytes = await readCappedBytes(response);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
}

// Một request có hạn 15 giây. Mạng hỏng hoặc quá hạn ⇒ `GOOGLE_UNAVAILABLE`; phản hồi vượt trần dung lượng ⇒
// `GOOGLE_RESPONSE_TOO_LARGE` (thử lại không giúp được gì). Chỉ ghi `error.name` vào log vì message của lỗi mạng
// có thể chứa URL. HTTP lỗi **không** ném ở đây — nơi gọi quyết định theo status.
export async function sendJson(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  logger: ClientLogger,
  phase: GoogleCallPhase,
): Promise<HttpResult> {
  try {
    // `redirect: "error"`: cả token lẫn Ads API đều không cần chuyển hướng; đi theo sẽ biến một lần gọi
    // tới Google thành lần gọi tới địa chỉ khác.
    const response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    });
    const requestId = safeRequestIdOf(response.headers.get("request-id"));
    return { status: response.status, ok: response.ok, body: await readJsonBody(response), requestId };
  } catch (error) {
    logger.warn(`Google ${phase}: không gọi được (${error instanceof Error ? error.name : "unknown"})`);
    throw new GooglePlatformError(
      error instanceof ResponseTooLargeError ? "GOOGLE_RESPONSE_TOO_LARGE" : "GOOGLE_UNAVAILABLE",
    );
  }
}

// HTTP lỗi ⇒ `GooglePlatformError`. Log chỉ có phase, status, mã gốc và reason — không body, không header.
export function failureFrom(result: HttpResult, logger: ClientLogger, phase: GoogleCallPhase): GooglePlatformError {
  const failure = googleFailureOf(result.status, result.body, phase);
  logger.warn(`Google ${phase}: HTTP ${String(result.status)}, mã gốc ${failure.rawCode ?? "-"} ⇒ ${failure.reason}`);
  return new GooglePlatformError(failure.reason);
}
