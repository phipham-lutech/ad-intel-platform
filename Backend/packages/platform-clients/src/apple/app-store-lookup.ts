import { z } from "zod";

import { UpstreamError } from "../errors";

import type { FetchLike } from "../http";

export const APP_STORE_LOOKUP_URL = "https://itunes.apple.com/lookup";
export const APP_STORE_LOOKUP_TIMEOUT_MS = 15_000;
// The Lookup API takes a comma-separated list; the chunk keeps the URL short and the answer whole.
export const APP_STORE_LOOKUP_CHUNK = 100;
// An App is only listed in the storefronts it is sold in: the US one first, then Vietnam for what it did not know.
const STOREFRONTS = ["us", "vn"] as const;

const SAFE_ERROR_NAME = /^[A-Za-z]{1,40}$/;
const APP_STORE_NUMBER = /^\d+$/;

const bodySchema = z.object({
  results: z.array(z.object({ trackId: z.number().optional(), bundleId: z.string().min(1).optional() })),
});

export interface AppStoreLookupOptions {
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
}

// Apple's public Lookup API: no key, and it is only ever sent App Store numbers.
export class AppStoreLookupClient {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(options: AppStoreLookupOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? APP_STORE_LOOKUP_TIMEOUT_MS;
  }

  // Bundle ID by App Store number. A number Apple does not list (App removed or never released) is left out.
  async bundleIds(appStoreIds: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const country of STOREFRONTS) {
      const wanted = appStoreIds.filter((id) => APP_STORE_NUMBER.test(id) && !found.has(id));
      for (let start = 0; start < wanted.length; start += APP_STORE_LOOKUP_CHUNK) {
        const chunk = wanted.slice(start, start + APP_STORE_LOOKUP_CHUNK);
        for (const [id, bundleId] of await this.lookup(chunk, country)) found.set(id, bundleId);
      }
    }
    return found;
  }

  private async lookup(ids: readonly string[], country: string): Promise<[string, string][]> {
    const url = `${APP_STORE_LOOKUP_URL}?id=${ids.join(",")}&country=${country}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: "GET", signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error) {
      const name = error instanceof Error && SAFE_ERROR_NAME.test(error.name) ? error.name : "unknown";
      throw new UpstreamError(`App Store lookup: network error ${name}`);
    }
    if (!response.ok) throw new UpstreamError(`App Store lookup: HTTP ${String(response.status)}`);
    const parsed = bodySchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new UpstreamError("App Store lookup: unexpected body");
    return parsed.data.results.flatMap(({ trackId, bundleId }): [string, string][] =>
      trackId === undefined || bundleId === undefined ? [] : [[String(trackId), bundleId]],
    );
  }
}
