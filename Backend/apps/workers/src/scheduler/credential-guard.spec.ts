import {
  guardPullHandler,
  guardPullHandlers,
  SKIPPED_CREDENTIAL_INACTIVE,
  SKIPPED_NOT_TRACKED,
} from "./credential-guard";
import { MemorySchedulerStore } from "./testing/memory-store";

import type { PullContext, PullJobData } from "../runtime/pull-processor";

const context = {} as PullContext;

function data(platform: string, accountId: string): PullJobData {
  return { platform, accountId, date: "2026-12-12", kind: "delivery" };
}

function setup(): MemorySchedulerStore {
  const store = new MemorySchedulerStore();
  store.addCredential("cred-1", "meta");
  store.addAccount({ id: "acc-1", platform: "meta", externalId: "act_1", isTracked: true, credentialId: "cred-1" });
  return store;
}

describe("guardPullHandler", () => {
  it("runs the puller for a tracked Ad Account with an active credential", async () => {
    const calls: string[] = [];
    const guarded = guardPullHandler(setup(), (job) => Promise.resolve(calls.push(job.accountId)));

    await guarded(data("meta", "act_1"), context);

    expect(calls).toEqual(["act_1"]);
  });

  it("skips the pull without touching the platform once the credential is revoked", async () => {
    const store = setup();
    store.setCredentialStatus("cred-1", "error");
    const calls: string[] = [];
    const guarded = guardPullHandler(store, (job) => Promise.resolve(calls.push(job.accountId)));

    const result = await guarded(data("meta", "act_1"), context);

    expect(calls).toEqual([]);
    expect(result).toEqual({ status: "skipped", reason: SKIPPED_CREDENTIAL_INACTIVE });
  });

  it("skips the pull for a disabled credential too", async () => {
    const store = setup();
    store.setCredentialStatus("cred-1", "disabled");
    const guarded = guardPullHandler(store, () => Promise.resolve("ran"));
    expect(await guarded(data("meta", "act_1"), context)).toMatchObject({ status: "skipped" });
  });

  it("skips the pull of an Ad Account that is no longer tracked or is unknown", async () => {
    const store = setup();
    const guarded = guardPullHandler(store, () => Promise.resolve("ran"));
    const account = store.accounts.get("acc-1");
    if (account) {
      account.isTracked = false;
    }
    expect(await guarded(data("meta", "act_1"), context)).toEqual({ status: "skipped", reason: SKIPPED_NOT_TRACKED });
    expect(await guarded(data("meta", "act_404"), context)).toEqual({ status: "skipped", reason: SKIPPED_NOT_TRACKED });
  });

  it("resumes the pulls once a credential replaces the revoked one", async () => {
    const store = setup();
    store.setCredentialStatus("cred-1", "error");
    const guarded = guardPullHandler(store, () => Promise.resolve("ran"));
    expect(await guarded(data("meta", "act_1"), context)).toMatchObject({ status: "skipped" });

    store.addCredential("cred-2", "meta");
    store.replaceCredential("acc-1", "cred-2");

    expect(await guarded(data("meta", "act_1"), context)).toBe("ran");
  });
});

describe("guardPullHandlers", () => {
  it("guards every platform handler and keeps the platform keys", async () => {
    const store = setup();
    store.setCredentialStatus("cred-1", "error");
    const guarded = guardPullHandlers(store, {
      meta: () => Promise.resolve("meta"),
      google: () => Promise.resolve("google"),
    });

    expect(Object.keys(guarded).sort()).toEqual(["google", "meta"]);
    expect(await guarded.meta?.(data("meta", "act_1"), context)).toMatchObject({ status: "skipped" });
  });
});
