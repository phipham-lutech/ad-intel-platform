import { loadSchedulerConfig } from "./config";
import { isPositiveMoney, runAccountDiscovery, type AccountDiscoverySource } from "./discovery";
import { MemorySchedulerStore } from "./testing/memory-store";

import type { DiscoveredAccount } from "./types";

const NOW = Date.parse("2026-12-13T02:00:00+07:00");
const config = loadSchedulerConfig({});

function discovered(externalId: string, recentSpend: string | null): DiscoveredAccount {
  return { externalId, name: `Account ${externalId}`, currency: "USD", timezone: "Asia/Ho_Chi_Minh", recentSpend };
}

function sourceOf(accounts: DiscoveredAccount[]): AccountDiscoverySource & { calls: number } {
  const source = {
    calls: 0,
    listAccounts: () => {
      source.calls += 1;
      return Promise.resolve(accounts);
    },
  };
  return source;
}

function setup(): MemorySchedulerStore {
  const store = new MemorySchedulerStore();
  store.addCredential("cred-1", "meta");
  return store;
}

function run(
  store: MemorySchedulerStore,
  sources: Record<string, AccountDiscoverySource>,
): ReturnType<typeof runAccountDiscovery> {
  return runAccountDiscovery({ store, sources, config, now: () => NOW });
}

describe("isPositiveMoney", () => {
  it.each([
    ["12.5", true],
    ["0.000001", true],
    ["100", true],
    ["0", false],
    ["0.00", false],
    ["", false],
    ["-5", false],
    ["abc", false],
  ])("reads %s as %s", (value, expected) => {
    expect(isPositiveMoney(value)).toBe(expected);
  });
});

describe("runAccountDiscovery", () => {
  it("raises untracked_account for a new Ad Account that has Spend and is not tracked", async () => {
    const store = setup();

    const report = await run(store, { meta: sourceOf([discovered("act_900", "152.40")]) });

    expect(report).toMatchObject({ discovered: 1, alertsOpened: 1 });
    const [alert] = store.openAlerts("untracked_account");
    expect(alert?.ref.platform).toBe("meta");
    const saved = [...store.accounts.values()].find((account) => account.externalId === "act_900");
    expect(saved).toMatchObject({ isTracked: false, credentialId: "cred-1" });
    expect(saved?.lastSeenSpendAt).toEqual(new Date(NOW));
    expect(alert?.ref.ad_account_id).toBe(saved?.id);
  });

  it("does not raise it twice for the same Ad Account", async () => {
    const store = setup();
    const source = sourceOf([discovered("act_900", "152.40")]);
    await run(store, { meta: source });
    const report = await run(store, { meta: source });
    expect(report.alertsOpened).toBe(0);
    expect(store.openAlerts("untracked_account")).toHaveLength(1);
  });

  it("raises nothing for an Ad Account without Spend or with unknown Spend", async () => {
    const store = setup();
    await run(store, {
      meta: sourceOf([discovered("act_1", "0"), discovered("act_2", "0.00"), discovered("act_3", null)]),
    });
    expect(store.openAlerts("untracked_account")).toEqual([]);
    expect(store.accounts.size).toBe(3);
  });

  it("raises nothing for a tracked Ad Account", async () => {
    const store = setup();
    store.addAccount({ id: "acc-t", platform: "meta", externalId: "act_5", isTracked: true, credentialId: "cred-1" });
    const report = await run(store, { meta: sourceOf([discovered("act_5", "900")]) });
    expect(report.alertsOpened).toBe(0);
    expect(store.accounts.size).toBe(1);
  });

  it("closes the alert once the Ad Account is tracked", async () => {
    const store = setup();
    const source = sourceOf([discovered("act_900", "152.40")]);
    await run(store, { meta: source });
    const id = [...store.accounts.values()][0]?.id ?? "";
    const account = store.accounts.get(id);
    if (account) {
      account.isTracked = true;
    }
    const report = await run(store, { meta: source });
    expect(report.alertsResolved).toBe(1);
    expect(store.openAlerts("untracked_account")).toEqual([]);
  });

  it("closes the alert when the Ad Account stops spending", async () => {
    const store = setup();
    await run(store, { meta: sourceOf([discovered("act_900", "152.40")]) });
    const report = await run(store, { meta: sourceOf([discovered("act_900", "0")]) });
    expect(report.alertsResolved).toBe(1);
    expect(store.openAlerts("untracked_account")).toEqual([]);
  });

  it("keeps going when one credential cannot be listed", async () => {
    const store = setup();
    store.addCredential("cred-2", "meta");
    let call = 0;
    const flaky: AccountDiscoverySource = {
      listAccounts: () => {
        call += 1;
        return call === 1 ? Promise.reject(new Error("token expired")) : Promise.resolve([discovered("act_7", "10")]);
      },
    };
    const report = await run(store, { meta: flaky });
    expect(report).toMatchObject({ failedCredentialIds: ["cred-1"], alertsOpened: 1 });
  });

  it("reports the platforms it has no source for", async () => {
    const store = setup();
    store.addCredential("cred-g", "google");
    const report = await run(store, { meta: sourceOf([]) });
    expect(report.skippedPlatforms).toEqual(["google"]);
  });
});
