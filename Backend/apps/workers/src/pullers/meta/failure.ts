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

export function classifyFailure(error: unknown): FailureAction {
  if (error instanceof MetaQuotaError) {
    return {
      action: "rate_limit",
      error: new RateLimitedError(error.retryAfterMs ?? APP_REGAIN_ESTIMATE_MS, "platform"),
    };
  }
  if (error instanceof GraphApiError) {
    const ref = metaErrorRefOf(error);
    if (error.kind === "AUTH" && ref !== null) {
      return { action: "credential", rejection: { ref, message: error.metaMessage ?? error.message } };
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
