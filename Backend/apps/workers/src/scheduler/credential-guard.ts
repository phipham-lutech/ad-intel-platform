import type { SchedulerStore } from "./types";
import type { PlatformPullHandlers, PullHandler } from "../runtime/pull-processor";

export const SKIPPED_CREDENTIAL_INACTIVE = "credential_inactive";
export const SKIPPED_NOT_TRACKED = "account_not_tracked";

export interface GuardSkip {
  status: "skipped";
  reason: typeof SKIPPED_CREDENTIAL_INACTIVE | typeof SKIPPED_NOT_TRACKED;
}

type AccountStates = Pick<SchedulerStore, "accountState">;

// Pulls already waiting in a queue when a credential is revoked must not call the platform with the dead credential
// (spec 7.5b, Review Focus 3). The guard checks the Ad Account just before the puller runs and finishes the job as
// skipped instead, leaving its Watermarks pending. Once a credential replaces the revoked one the guard lets the pulls
// through again, with no change to the queued jobs.
export function guardPullHandler<R>(store: AccountStates, handler: PullHandler<R>): PullHandler<R | GuardSkip> {
  return async (data, context) => {
    const state = await store.accountState(data.platform, data.accountId);
    if (!state?.tracked) {
      return { status: "skipped", reason: SKIPPED_NOT_TRACKED };
    }
    if (state.credentialStatus !== "active") {
      return { status: "skipped", reason: SKIPPED_CREDENTIAL_INACTIVE };
    }
    return handler(data, context);
  };
}

export function guardPullHandlers<R>(store: AccountStates, handlers: PullHandler<R>): PullHandler<R | GuardSkip>;
export function guardPullHandlers<R>(
  store: AccountStates,
  handlers: PlatformPullHandlers<R>,
): PlatformPullHandlers<R | GuardSkip>;
export function guardPullHandlers<R>(
  store: AccountStates,
  handlers: PullHandler<R> | PlatformPullHandlers<R>,
): PullHandler<R | GuardSkip> | PlatformPullHandlers<R | GuardSkip>;
export function guardPullHandlers<R>(
  store: AccountStates,
  handlers: PullHandler<R> | PlatformPullHandlers<R>,
): PullHandler<R | GuardSkip> | PlatformPullHandlers<R | GuardSkip> {
  if (typeof handlers === "function") {
    return guardPullHandler(store, handlers);
  }
  return Object.fromEntries(
    Object.entries(handlers).map(([platform, handler]) => [platform, guardPullHandler(store, handler)]),
  );
}
