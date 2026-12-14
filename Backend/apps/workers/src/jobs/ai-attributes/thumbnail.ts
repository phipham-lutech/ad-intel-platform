import type { ThumbnailFetcher, ThumbnailImage } from "./types";

export const THUMBNAIL_MAX_BYTES = 4 * 1024 * 1024;
export const THUMBNAIL_TIMEOUT_MS = 15_000;

const ACCEPTED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export class ThumbnailError extends Error {
  constructor(readonly reason: "NOT_HTTPS" | "HTTP_STATUS" | "NOT_IMAGE" | "TOO_LARGE" | "NETWORK") {
    super(`thumbnail unavailable: ${reason}`);
    this.name = "ThumbnailError";
  }
}

export interface ThumbnailFetcherOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

// Thumbnail URLs come from Ad Platform payloads, so only https is followed and the body is capped before it is read
// into memory and forwarded to a model provider.
export function createThumbnailFetcher(options: ThumbnailFetcherOptions = {}): ThumbnailFetcher {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? THUMBNAIL_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? THUMBNAIL_MAX_BYTES;
  return async (url): Promise<ThumbnailImage> => {
    if (!url.startsWith("https://")) throw new ThumbnailError("NOT_HTTPS");
    let response: Response;
    try {
      response = await doFetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new ThumbnailError("NETWORK");
    }
    if (!response.ok) throw new ThumbnailError("HTTP_STATUS");
    const mimeType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!ACCEPTED_MIME.has(mimeType)) throw new ThumbnailError("NOT_IMAGE");
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > maxBytes) throw new ThumbnailError("TOO_LARGE");
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await response.arrayBuffer());
    } catch {
      throw new ThumbnailError("NETWORK");
    }
    if (bytes.length > maxBytes) throw new ThumbnailError("TOO_LARGE");
    return { mimeType, dataBase64: bytes.toString("base64") };
  };
}
