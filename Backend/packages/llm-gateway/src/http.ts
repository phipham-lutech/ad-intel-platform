import { LlmProviderError, providerReasonOfStatus } from "./errors";

import type { FetchLike } from "./types";

export const LLM_DEFAULT_TIMEOUT_MS = 60_000;

const SAFE_ERROR_NAME = /^[A-Za-z]{1,40}$/;

// Một lần POST JSON. Lỗi mạng, timeout, HTTP khác 2xx đều thành LlmProviderError với message cố định: chữ của lỗi mạng
// và body lỗi của nhà cung cấp có thể chứa URL hay key nên không đi tiếp.
export async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Readonly<Record<string, string>>,
  body: unknown,
  timeoutMs: number,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error && SAFE_ERROR_NAME.test(error.name) ? error.name : "";
    throw new LlmProviderError(name === "TimeoutError" || name === "AbortError" ? "TIMEOUT" : "NETWORK");
  }
  if (!response.ok) throw new LlmProviderError(providerReasonOfStatus(response.status), response.status);
  try {
    return await response.json();
  } catch {
    throw new LlmProviderError("RESPONSE_INVALID", response.status);
  }
}
