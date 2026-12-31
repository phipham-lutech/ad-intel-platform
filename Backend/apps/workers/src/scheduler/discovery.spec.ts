import { loadSchedulerConfig } from "./config";
import { isPositiveMoney, runAccountDiscovery, type AccountDiscoverySource } from "./discovery";
import { MemorySchedulerStore } from "./testing/memory-store";

import type { AccountListing, DiscoveredAccount } from "./types";

const NOW = Date.parse("2026-12-13T02:00:00+07:00");
const config = loadSchedulerConfig({});

function discovered(externalId: string, recentSpend: string | null): DiscoveredAccount {
  return { externalId, name: `Account ${externalId}`, currency: "USD", timezone: "Asia/Ho_Chi_Minh", recentSpend };
}

function listing(accounts: DiscoveredAccount[], overrides: Partial<AccountListing> = {}): AccountListing {
  return { accounts, listedIds: accounts.map((account) => account.externalId), exact: true, ...overrides };
}

function sourceOf(accounts: DiscoveredAccount[]): AccountDiscoverySource & { calls: number } {
  const source = {
    calls: 0,
    listAccounts: () => {
      source.calls += 1;
      return Promise.resolve(listing(accounts));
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
        return call === 1
          ? Promise.reject(new Error("token expired"))
          : Promise.resolve(listing([discovered("act_7", "10")]));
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

  describe("account status", () => {
    const status = (externalId: string, value: "active" | "inactive"): DiscoveredAccount => ({
      ...discovered(externalId, null),
      status: value,
      ...(value === "inactive" ? { statusReason: "META_ACCOUNT_STATUS_2" } : {}),
    });

    function tracked(inactive = false): MemorySchedulerStore {
      const store = setup();
      for (const externalId of ["act_1", "act_2"]) {
        store.addAccount({
          id: externalId,
          platform: "meta",
          externalId,
          isTracked: true,
          credentialId: "cred-1",
          inactive,
        });
      }
      return store;
    }

    async function check(
      store: MemorySchedulerStore,
      answer: AccountListing,
    ): Promise<{ report: Awaited<ReturnType<typeof run>>; warnings: string[]; pulled: string[] }> {
      const warnings: string[] = [];
      const report = await runAccountDiscovery({
        store,
        sources: { meta: { listAccounts: () => Promise.resolve(answer) } },
        config,
        now: () => NOW,
        warn: (message) => warnings.push(message),
      });
      return { report, warnings, pulled: (await store.trackedAccounts()).map((account) => account.externalId) };
    }

    it("stops pulling a tracked Ad Account the platform reports inactive and names it", async () => {
      const { report, warnings, pulled } = await check(
        tracked(),
        listing([status("act_1", "active"), status("act_2", "inactive")]),
      );
      expect(report).toMatchObject({ stopped: 1, resumed: 0 });
      expect(pulled).toEqual(["act_1"]);
      expect(warnings).toEqual([expect.stringContaining("act_2")]);
    });

    it("pulls it again once the platform reports it active", async () => {
      const { report, pulled } = await check(
        tracked(true),
        listing([status("act_1", "active"), status("act_2", "inactive")]),
      );
      expect(report).toMatchObject({ stopped: 0, resumed: 1 });
      expect(pulled).toEqual(["act_1"]);
    });

    it("takes no Ad Account as gone from an empty or a wider list", async () => {
      expect((await check(tracked(), listing([]))).pulled).toEqual(["act_1", "act_2"]);
      const store = tracked();
      const wider = await check(
        store,
        listing([status("act_1", "inactive"), status("act_9", "active")], { exact: false }),
      );
      expect(wider.pulled).toEqual(["act_2"]);
      expect(wider.report.discovered).toBe(0);
      expect(store.accounts.size).toBe(2);
    });

    it("changes no status and says why when the list cannot be read", async () => {
      const store = tracked();
      const warnings: string[] = [];
      const report = await runAccountDiscovery({
        store,
        sources: { meta: { listAccounts: () => Promise.reject(new Error("token expired")) } },
        config,
        now: () => NOW,
        warn: (message) => warnings.push(message),
      });
      expect(report).toMatchObject({ stopped: 0, failedCredentialIds: ["cred-1"] });
      expect(await store.trackedAccounts()).toHaveLength(2);
      expect(warnings).toEqual(["could not list the Ad Accounts of meta credential cred-1: token expired"]);
    });
  });
});
