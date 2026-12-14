import type { ReadableStreamDefaultReader } from "node:stream/web";

export type ThumbnailFetchErrorCode = "invalid_url" | "http_status" | "not_image" | "too_large" | "timeout" | "network";

export class ThumbnailFetchError extends Error {
  constructor(
    readonly code: ThumbnailFetchErrorCode,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ThumbnailFetchError";
  }
}

export type ThumbnailFetcher = (url: string) => Promise<Buffer>;

export interface ThumbnailFetcherOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;

function parseHttpsUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ThumbnailFetchError("invalid_url", "thumbnail url is not a valid url", false);
  }
  if (parsed.protocol !== "https:") {
    throw new ThumbnailFetchError("invalid_url", "thumbnail url must use https", false);
  }
  return parsed;
}

async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ThumbnailFetchError("too_large", `thumbnail is larger than ${String(maxBytes)} bytes`, false);
  }
  if (response.body === null) return Buffer.alloc(0);
  const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ThumbnailFetchError("too_large", `thumbnail is larger than ${String(maxBytes)} bytes`, false);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// Thumbnail URLs come from Ad Platform responses, so only https, a size cap and a deadline are accepted.
export function createThumbnailFetcher(options: ThumbnailFetcherOptions = {}): ThumbnailFetcher {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return async (rawUrl) => {
    const url = parseHttpsUrl(rawUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
    try {
      const response = await doFetch(url, { signal: controller.signal, redirect: "error" });
      if (!response.ok) {
        const retryable = response.status === HTTP_TOO_MANY_REQUESTS || response.status >= HTTP_SERVER_ERROR;
        throw new ThumbnailFetchError("http_status", `thumbnail host answered ${String(response.status)}`, retryable);
      }
      const type = response.headers.get("content-type") ?? "";
      if (!type.toLowerCase().startsWith("image/")) {
        throw new ThumbnailFetchError(
          "not_image",
          `thumbnail content type is ${type === "" ? "missing" : type}`,
          false,
        );
      }
      return await readCapped(response, maxBytes);
    } catch (error) {
      if (error instanceof ThumbnailFetchError) throw error;
      if (controller.signal.aborted) {
        throw new ThumbnailFetchError("timeout", `thumbnail host did not answer in ${String(timeoutMs)} ms`, true);
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new ThumbnailFetchError("network", `thumbnail download failed: ${reason}`, true);
    } finally {
      clearTimeout(timer);
    }
  };
}
