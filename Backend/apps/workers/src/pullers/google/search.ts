import {
  GOOGLE_OPERATION_BUDGET_MS,
  GOOGLE_SEARCH_MAX_PAGES,
  GooglePlatformError,
  normalizeCustomerId,
  type GoogleAdsClient,
  type ServiceAccountKey,
} from "@adintel/platform-clients";
import { z } from "zod";

import { GoogleCredentialError, GoogleRequestError } from "./errors";
import { quotaFailure } from "./quota";

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_REQUEST_TIMEOUT = 408;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;

export const TOKEN_REJECTED = "GOOGLE_TOKEN_REJECTED";

const pageSchema = z.object({
  results: z.array(z.unknown()).optional(),
  nextPageToken: z.string().optional(),
});

export interface GoogleSearchTarget {
  client: GoogleAdsClient;
  credentialId: string;
  key: ServiceAccountKey;
  customerId: string;
  loginCustomerId: string | null;
}

export interface SearchHooks {
  signal: AbortSignal;
  // Google counts a search as one operation of the daily quota however many pages it has.
  takeToken(operations: number): Promise<void>;
  now(): number;
}

export interface SearchOutcome {
  rows: unknown[];
  pages: number;
}

// Google's own words for a refusal (error.message), kept on the dead letter so the cause is not
// hidden behind the reason.
function googleMessageOf(body: unknown): string | undefined {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" ? message.slice(0, 300) : undefined;
}

function failureOf(status: number, body: unknown, target: GoogleSearchTarget): Error {
  if (status === HTTP_UNAUTHORIZED) {
    return new GoogleCredentialError(TOKEN_REJECTED, target.credentialId, googleMessageOf(body));
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return quotaFailure(body, target.key.clientEmail);
  }
  if (status === HTTP_FORBIDDEN) {
    return new GoogleRequestError("access_denied", status);
  }
  if (status === HTTP_REQUEST_TIMEOUT || status >= HTTP_SERVER_ERROR_MIN) {
    return new GooglePlatformError("GOOGLE_UNAVAILABLE");
  }
  return new GoogleRequestError("bad_request", status, googleMessageOf(body));
}

// Pages through googleAds:search one request at a time so each request takes a token from the Ad Account bucket and a
// 429 keeps its status. Hitting the page cap or the time budget throws: a cut result is worse than an error.
export async function searchAll(target: GoogleSearchTarget, query: string, hooks: SearchHooks): Promise<SearchOutcome> {
  const customerId = normalizeCustomerId(target.customerId);
  if (customerId === null) {
    throw new GoogleRequestError("bad_request", null);
  }
  const deadline = hooks.now() + GOOGLE_OPERATION_BUDGET_MS;
  const rows: unknown[] = [];
  let pageToken: string | undefined;
  for (let page = 1; page <= GOOGLE_SEARCH_MAX_PAGES; page += 1) {
    hooks.signal.throwIfAborted();
    if (hooks.now() > deadline) {
      throw new GooglePlatformError("GOOGLE_UNAVAILABLE");
    }
    await hooks.takeToken(page === 1 ? 1 : 0);
    const result = await target.client.call(target.credentialId, target.key, {
      method: "POST",
      path: `customers/${customerId}/googleAds:search`,
      ...(target.loginCustomerId === null ? {} : { loginCustomerId: target.loginCustomerId }),
      body: { query, ...(pageToken === undefined ? {} : { pageToken }) },
    });
    if (!result.ok) {
      throw failureOf(result.status, result.body, target);
    }
    const parsed = pageSchema.safeParse(result.body);
    if (!parsed.success) {
      throw new GoogleRequestError("bad_response", result.status);
    }
    rows.push(...(parsed.data.results ?? []));
    pageToken = parsed.data.nextPageToken;
    if (pageToken === undefined || pageToken === "") {
      return { rows, pages: page };
    }
  }
  throw new GooglePlatformError("GOOGLE_UNAVAILABLE");
}
