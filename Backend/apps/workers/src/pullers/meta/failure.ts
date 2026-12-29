import {
  APP_REGAIN_ESTIMATE_MS,
  GraphApiError,
  MetaQuotaError,
  UpstreamError,
  metaErrorRefOf,
  type MetaErrorRef,
} from "@adintel/platform-clients";
import { UnrecoverableError } from "bullmq";

import { RateLimitedError } from "../../runtime/pull-processor";

export interface CredentialRejection {
  ref: MetaErrorRef;
  message: string;
}

// What the job does about an error from Meta (spec 15). Quota waits, an invalid token stops the account, a server
// error is left to the BullMQ backoff, and a request Meta calls invalid or a list that is cut would fail the same way
// on every retry, so those go to the dead letter queue.
export type FailureAction =
  | { action: "rate_limit"; error: RateLimitedError }
  | { action: "credential"; rejection: CredentialRejection }
  | { action: "stop"; error: UnrecoverableError }
  | { action: "retry" };

// Only an invalid, expired or revoked token (190 and its subcodes, 102 session) marks the shared credential. A missing
// permission (200, 294) can belong to one Ad Account, for example the System User was removed from it, so it stops that
// job only and leaves the other Ad Accounts on the same credential running.
// UNVERIFIED(SPK-003): that 200 and 294 never mean a token problem on the insights and structure edges
const TOKEN_ERROR_CODES: ReadonlySet<number> = new Set([102, 190]);

// A wrong app secret comes back as code 100, the code of every invalid parameter; only the text tells it apart
// ("Invalid appsecret_proof provided in the API argument"). It fails every call of the credential the same way.
const APP_SECRET_MESSAGE = /appsecret_proof/i;

function refusesCredential(error: GraphApiError): boolean {
  if (error.kind === "AUTH") return TOKEN_ERROR_CODES.has(error.metaCode ?? -1);
  return error.metaCode === 100 && APP_SECRET_MESSAGE.test(error.metaMessage ?? "");
}

export function classifyFailure(error: unknown): FailureAction {
  if (error instanceof MetaQuotaError) {
    return {
      action: "rate_limit",
      error: new RateLimitedError(error.retryAfterMs ?? APP_REGAIN_ESTIMATE_MS, "platform"),
    };
  }
  if (error instanceof GraphApiError) {
    const ref = metaErrorRefOf(error);
    if (ref !== null && refusesCredential(error)) {
      return { action: "credential", rejection: { ref, message: error.metaMessage ?? error.message } };
    }
    if (error.kind === "AUTH") {
      return { action: "stop", error: new UnrecoverableError(error.message) };
    }
    if (error.kind === "TRANSIENT") {
      return { action: "retry" };
    }
    if (error.kind === "RATE_LIMIT") {
      return { action: "rate_limit", error: new RateLimitedError(APP_REGAIN_ESTIMATE_MS, "platform") };
    }
    return { action: "stop", error: new UnrecoverableError(error.message) };
  }
  if (error instanceof UpstreamError) {
    return { action: "stop", error: new UnrecoverableError(error.message) };
  }
  return { action: "retry" };
}
