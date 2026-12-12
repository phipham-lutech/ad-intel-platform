import { FxSourceError } from "./errors";

import type { FetchLike } from "../http";

const SAFE_ERROR_NAME = /^[A-Za-z]{1,40}$/;

// Một lần GET JSON. HTTP khác 2xx hoặc mạng đứt ⇒ UNAVAILABLE; body không phải JSON ⇒ INVALID. Chữ của lỗi mạng không
// đi tiếp (có thể chứa URL).
export async function getJson(fetchImpl: FetchLike, url: string, timeoutMs: number): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error && SAFE_ERROR_NAME.test(error.name) ? error.name : "unknown";
    throw new FxSourceError("FX_SOURCE_UNAVAILABLE", `lỗi mạng: ${name}`);
  }
  if (!response.ok) throw new FxSourceError("FX_SOURCE_UNAVAILABLE", `HTTP ${String(response.status)}`);
  try {
    return await response.json();
  } catch {
    throw new FxSourceError("FX_SOURCE_INVALID", "body không phải JSON");
  }
}
