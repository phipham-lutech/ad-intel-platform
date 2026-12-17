import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

import type { ThumbnailFetcher, ThumbnailImage } from "./types";

export const THUMBNAIL_MAX_BYTES = 4 * 1024 * 1024;
export const THUMBNAIL_TIMEOUT_MS = 15_000;
export const THUMBNAIL_MAX_REDIRECTS = 3;

const ACCEPTED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type ThumbnailFailure =
  "NOT_HTTPS" | "BLOCKED_HOST" | "HTTP_STATUS" | "NOT_IMAGE" | "TOO_LARGE" | "TOO_MANY_REDIRECTS" | "NETWORK";

export class ThumbnailError extends Error {
  constructor(readonly reason: ThumbnailFailure) {
    super(`thumbnail unavailable: ${reason}`);
    this.name = "ThumbnailError";
  }
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface ThumbnailFetcherOptions {
  fetch?: typeof fetch;
  lookup?: (hostname: string) => Promise<ResolvedAddress[]>;
  timeoutMs?: number;
  maxBytes?: number;
}

// Loopback, private, carrier-grade NAT (cloud metadata such as 100.100.100.200), link-local (169.254.169.254),
// multicast and reserved ranges: a thumbnail URL taken from an Ad Platform payload must never reach any of them.
const INTERNAL = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  INTERNAL.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  INTERNAL.addSubnet(network, prefix, "ipv6");
}

const MAPPED_V4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;

export function isInternalAddress(address: string): boolean {
  const mapped = MAPPED_V4.exec(address)?.[1];
  if (mapped !== undefined) return isInternalAddress(mapped);
  const family = isIP(address);
  if (family === 4) return INTERNAL.check(address, "ipv4");
  if (family === 6) return INTERNAL.check(address, "ipv6");
  return true;
}

const systemLookup = (hostname: string): Promise<ResolvedAddress[]> => dnsLookup(hostname, { all: true });

// Checks every address the host resolves to before each hop. fetch resolves the name again when it connects, so a
// rebinding DNS answer between the two lookups is not covered; the hosts come from Ad Platform payloads, not users.
async function assertPublicHost(url: string, lookup: (hostname: string) => Promise<ResolvedAddress[]>): Promise<void> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (isIP(host) !== 0) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host)).map((resolved) => resolved.address);
    } catch {
      throw new ThumbnailError("NETWORK");
    }
  }
  if (addresses.length === 0 || addresses.some(isInternalAddress)) throw new ThumbnailError("BLOCKED_HOST");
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

// Thumbnail URLs come from Ad Platform payloads, so only https to a public address is followed, including every
// redirect hop, and the body is read as a stream that is cut off at the cap before it is forwarded to a model provider.
export function createThumbnailFetcher(options: ThumbnailFetcherOptions = {}): ThumbnailFetcher {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? THUMBNAIL_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? THUMBNAIL_MAX_BYTES;
  const lookup = options.lookup ?? systemLookup;
  return async (url): Promise<ThumbnailImage> => {
    const signal = AbortSignal.timeout(timeoutMs);
    let target = httpsUrl(url);
    let response: Response | undefined;
    for (let hop = 0; hop <= THUMBNAIL_MAX_REDIRECTS; hop += 1) {
      await assertPublicHost(target, lookup);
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
