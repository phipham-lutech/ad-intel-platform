import type { ThumbnailFetcher, ThumbnailImage } from "./types";

export const THUMBNAIL_MAX_BYTES = 4 * 1024 * 1024;
export const THUMBNAIL_TIMEOUT_MS = 15_000;
export const THUMBNAIL_MAX_REDIRECTS = 3;

const ACCEPTED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type ThumbnailFailure =
  "NOT_HTTPS" | "HTTP_STATUS" | "NOT_IMAGE" | "TOO_LARGE" | "TOO_MANY_REDIRECTS" | "NETWORK";

export class ThumbnailError extends Error {
  constructor(readonly reason: ThumbnailFailure) {
    super(`thumbnail unavailable: ${reason}`);
    this.name = "ThumbnailError";
  }
}

export interface ThumbnailFetcherOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

function httpsUrl(raw: string, base?: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw, base);
  } catch {
    throw new ThumbnailError("NOT_HTTPS");
  }
  if (parsed.protocol !== "https:") throw new ThumbnailError("NOT_HTTPS");
  return parsed.toString();
}

async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  if (response.body === null) return Buffer.alloc(0);
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const value = chunk.value;
      total += value.byteLength;
      if (total > maxBytes) throw new ThumbnailError("TOO_LARGE");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof ThumbnailError) throw error;
    throw new ThumbnailError("NETWORK");
  }
  return Buffer.concat(chunks, total);
}

// Thumbnail URLs come from Ad Platform payloads, so only https is followed, including every redirect hop, and the
// body is read as a stream that is cut off at the cap before it is forwarded to a model provider.
export function createThumbnailFetcher(options: ThumbnailFetcherOptions = {}): ThumbnailFetcher {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? THUMBNAIL_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? THUMBNAIL_MAX_BYTES;
  return async (url): Promise<ThumbnailImage> => {
    const signal = AbortSignal.timeout(timeoutMs);
    let target = httpsUrl(url);
    let response: Response | undefined;
    for (let hop = 0; hop <= THUMBNAIL_MAX_REDIRECTS; hop += 1) {
      let current: Response;
      try {
        current = await doFetch(target, { signal, redirect: "manual" });
      } catch {
        throw new ThumbnailError("NETWORK");
      }
      const location = current.headers.get("location");
      if (!REDIRECT_STATUSES.has(current.status) || location === null) {
        response = current;
        break;
      }
      await current.body?.cancel().catch(() => undefined);
      target = httpsUrl(location, target);
    }
    if (response === undefined) throw new ThumbnailError("TOO_MANY_REDIRECTS");
    if (!response.ok) throw new ThumbnailError("HTTP_STATUS");
    const mimeType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!ACCEPTED_MIME.has(mimeType)) throw new ThumbnailError("NOT_IMAGE");
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > maxBytes) throw new ThumbnailError("TOO_LARGE");
    const bytes = await readCapped(response, maxBytes);
    return { mimeType, dataBase64: bytes.toString("base64") };
  };
}
