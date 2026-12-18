import { z } from "zod";

import type { AdsManagementSettings } from "../../pullers/ads-management/config";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const VIDEO_ANALYSES_PATH = "/internal/v1/video-analyses";

// POST /internal/v1/video-analyses (contract §5). A rejected request may come without a request_id.
const requestResponseSchema = z.object({
  request_id: z.string().min(1).max(128).nullish(),
  status: z.enum(["queued", "already_ready", "rejected"]),
  reason: z.string().min(1).max(64).nullish(),
});

// GET /internal/v1/video-analyses/{request_id}. The contract does not list every status, so any short code is taken.
const statusResponseSchema = z.object({
  status: z.string().min(1).max(32),
  video_facts_status: z.string().min(1).max(32).nullish(),
  video_facts_error: z.string().min(1).max(64).nullish(),
  reason: z.string().min(1).max(64).nullish(),
});

export interface VideoAnalysisRequest {
  adAccountExternalId: string;
  videoId: string;
}

export type RequestResult =
  | {
      kind: "answered";
      requestId: string | null;
      status: "queued" | "already_ready" | "rejected";
      reason: string | null;
    }
  | { kind: "endpoint_missing" }
  | { kind: "rate_limited" }
  | { kind: "unauthorized"; httpStatus: number }
  | { kind: "unavailable"; detail: string };

export type StatusResult =
  | {
      kind: "answered";
      status: string;
      videoFactsStatus: string | null;
      videoFactsError: string | null;
      reason: string | null;
    }
  | { kind: "not_found" }
  | { kind: "unauthorized"; httpStatus: number }
  | { kind: "unavailable"; detail: string };

export interface VideoAnalysisApi {
  request(input: VideoAnalysisRequest): Promise<RequestResult>;
  status(requestId: string): Promise<StatusResult>;
}

const SAFE_ERROR_NAME = /^[A-Za-z]{1,40}$/u;

// Meta Ad Account ids are stored with or without act_; Ads Management always uses the prefixed form.
export function metaAccountId(externalId: string): string {
  return externalId.startsWith("act_") ? externalId : `act_${externalId}`;
}

// Results never carry the URL, the API key or a response body, only an HTTP status or an error name.
export class AdsManagementVideoAnalysisClient implements VideoAnalysisApi {
  private readonly base: string;

  constructor(
    private readonly settings: Pick<AdsManagementSettings, "baseUrl" | "apiKey" | "timeoutMs">,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {
    this.base = `${settings.baseUrl.replace(/\/+$/u, "")}${VIDEO_ANALYSES_PATH}`;
  }

  async request(input: VideoAnalysisRequest): Promise<RequestResult> {
    const body = JSON.stringify({
      platform: "META",
      ad_account_external_id: metaAccountId(input.adAccountExternalId),
      video_id: input.videoId,
    });
    const sent = await this.send(this.base, { method: "POST", body });
    if ("detail" in sent) return { kind: "unavailable", detail: sent.detail };
    const { response } = sent;
    if (response.status === 404) return discard(response, { kind: "endpoint_missing" });
    if (response.status === 429) return discard(response, { kind: "rate_limited" });
    if (response.status === 401 || response.status === 403) {
      return discard(response, { kind: "unauthorized", httpStatus: response.status });
    }
    if (!response.ok) return discard(response, { kind: "unavailable", detail: `HTTP ${String(response.status)}` });
    const parsed = requestResponseSchema.safeParse(await readJson(response));
    if (!parsed.success) return { kind: "unavailable", detail: "response violates the video-analyses contract" };
    return {
      kind: "answered",
      requestId: parsed.data.request_id ?? null,
      status: parsed.data.status,
      reason: parsed.data.reason ?? null,
    };
  }

  async status(requestId: string): Promise<StatusResult> {
    const sent = await this.send(`${this.base}/${encodeURIComponent(requestId)}`, { method: "GET" });
    if ("detail" in sent) return { kind: "unavailable", detail: sent.detail };
    const { response } = sent;
    if (response.status === 404) return discard(response, { kind: "not_found" });
    if (response.status === 401 || response.status === 403) {
      return discard(response, { kind: "unauthorized", httpStatus: response.status });
    }
    if (!response.ok) return discard(response, { kind: "unavailable", detail: `HTTP ${String(response.status)}` });
    const parsed = statusResponseSchema.safeParse(await readJson(response));
    if (!parsed.success) return { kind: "unavailable", detail: "response violates the video-analyses contract" };
    return {
      kind: "answered",
      status: parsed.data.status,
      videoFactsStatus: parsed.data.video_facts_status ?? null,
      videoFactsError: parsed.data.video_facts_error ?? null,
      reason: parsed.data.reason ?? null,
    };
  }

  private async send(url: string, init: RequestInit): Promise<{ response: Response } | { detail: string }> {
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-Api-Key": this.settings.apiKey },
        signal: AbortSignal.timeout(this.settings.timeoutMs),
      });
      return { response };
    } catch (error) {
      const name = error instanceof Error && SAFE_ERROR_NAME.test(error.name) ? error.name : "unknown";
      return { detail: `network error: ${name}` };
    }
  }
}

async function discard<T>(response: Response, result: T): Promise<T> {
  await response.body?.cancel().catch(() => undefined);
  return result;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}
