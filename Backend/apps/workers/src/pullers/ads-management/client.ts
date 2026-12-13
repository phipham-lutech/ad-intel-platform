import { enrichmentCreativesV1 } from "@adintel/contracts";

import type { AdsManagementSettings } from "./config";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type AdsManagementErrorCode = "UNAVAILABLE" | "UNAUTHORIZED" | "INVALID_RESPONSE";

export class AdsManagementError extends Error {
  constructor(
    readonly code: AdsManagementErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AdsManagementError";
  }
}

export type EnrichmentCreative = enrichmentCreativesV1.EnrichmentCreative;
export type EnrichmentCreativesPage = enrichmentCreativesV1.EnrichmentCreativesPage;

export interface EnrichmentPageRequest {
  updatedSince: string | null;
  cursor: string | null;
  limit: number;
}

export interface EnrichmentSource {
  fetchPage(request: EnrichmentPageRequest, signal?: AbortSignal): Promise<EnrichmentCreativesPage>;
}

export const CREATIVES_PATH = "/internal/v1/creatives";

const SAFE_ERROR_NAME = /^[A-Za-z]{1,40}$/;
const MAX_ISSUES_REPORTED = 3;

function requestUrl(baseUrl: string, request: EnrichmentPageRequest): string {
  const url = new URL(`${baseUrl.replace(/\/+$/u, "")}${CREATIVES_PATH}`);
  if (request.updatedSince !== null) {
    url.searchParams.set("updated_since", request.updatedSince);
  }
  if (request.cursor !== null) {
    url.searchParams.set("cursor", request.cursor);
  }
  url.searchParams.set("limit", String(request.limit));
  return url.toString();
}

// Error text never carries the URL, the API key or a response body: a network error may embed the URL and a schema
// mismatch may embed values.
export class AdsManagementClient implements EnrichmentSource {
  constructor(
    private readonly settings: AdsManagementSettings,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  async fetchPage(request: EnrichmentPageRequest, signal?: AbortSignal): Promise<EnrichmentCreativesPage> {
    const timeout = AbortSignal.timeout(this.settings.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(requestUrl(this.settings.baseUrl, request), {
        method: "GET",
        headers: { Accept: "application/json", "X-Api-Key": this.settings.apiKey },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      const name = error instanceof Error && SAFE_ERROR_NAME.test(error.name) ? error.name : "unknown";
      throw new AdsManagementError("UNAVAILABLE", `network error: ${name}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
    }
    if (response.status === 401 || response.status === 403) {
      throw new AdsManagementError("UNAUTHORIZED", `HTTP ${String(response.status)}`);
    }
    if (!response.ok) {
      throw new AdsManagementError("UNAVAILABLE", `HTTP ${String(response.status)}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new AdsManagementError("INVALID_RESPONSE", "body is not JSON");
    }
    const parsed = enrichmentCreativesV1.EnrichmentCreativesPage.safeParse(body);
    if (!parsed.success) {
      const paths = parsed.error.issues
        .slice(0, MAX_ISSUES_REPORTED)
        .map((issue) => issue.path.map(String).join(".") || "(root)");
      throw new AdsManagementError(
        "INVALID_RESPONSE",
        `contract enrichment-creatives.v1 violated at ${paths.join(", ")}`,
      );
    }
    return parsed.data;
  }
}
