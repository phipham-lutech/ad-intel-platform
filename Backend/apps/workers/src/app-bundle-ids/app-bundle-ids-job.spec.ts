import { runAppBundleIds, type AppBundleIdsDeps, type BundleIdMatch } from "./app-bundle-ids-job";

import type { AdjustAppListing } from "@adintel/platform-clients";

const CHAT = { appId: "app-chat", storeId: "6446177789" };
const REMOVED = { appId: "app-removed", storeId: "6450000002" };

function listing(storeId: string, bundleId: string | null, os: "android" | "ios" = "ios"): AdjustAppListing {
  return { appToken: `tok${bundleId ?? ""}`, name: "App", stores: [{ os, storeId, bundleId }] };
}

function setup(over: Partial<AppBundleIdsDeps> = {}, apps = [CHAT, REMOVED]) {
  const saved: BundleIdMatch[] = [];
  const deps = {
    store: {
      iosAppsWithoutBundleId: () => Promise.resolve(apps),
      save: (matches: readonly BundleIdMatch[]) => {
        saved.push(...matches);
        return Promise.resolve(matches.length);
      },
    },
    lookup: jest.fn(() => Promise.resolve(new Map([[CHAT.storeId, "com.aichatbot.askmeall"]]))),
    adjustApps: jest.fn(() => Promise.resolve([listing(REMOVED.storeId, "com.example.removed")])),
    warn: jest.fn(),
    ...over,
  };
  return { deps, saved };
}

describe("runAppBundleIds", () => {
  it("takes the bundle ID from Apple and asks Adjust only for the rest", async () => {
    const { deps, saved } = setup();
    expect(await runAppBundleIds(deps)).toEqual({ saved: 2, unknown: [] });
    expect(deps.lookup).toHaveBeenCalledWith([CHAT.storeId, REMOVED.storeId]);
    expect(saved).toEqual([
      { ...CHAT, bundleId: "com.aichatbot.askmeall" },
      { ...REMOVED, bundleId: "com.example.removed" },
    ]);
  });

  it("calls no source when every App has one, and not Adjust when Apple knew them all", async () => {
    const none = setup({}, []);
    expect(await runAppBundleIds(none.deps)).toEqual({ saved: 0, unknown: [] });
    expect(none.deps.lookup).not.toHaveBeenCalled();
    const all = setup({}, [CHAT]);
    await runAppBundleIds(all.deps);
    expect(all.deps.adjustApps).not.toHaveBeenCalled();
  });

  it("still asks Adjust when Apple fails, and reports what nobody knows", async () => {
    const { deps } = setup({ lookup: () => Promise.reject(new Error("down")) });
    expect(await runAppBundleIds(deps)).toEqual({ saved: 1, unknown: [CHAT.storeId] });
    expect(deps.warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["two different bundle IDs", [listing(REMOVED.storeId, "com.a"), listing(REMOVED.storeId, "com.b")]],
    ["the App Store number itself", [listing(REMOVED.storeId, REMOVED.storeId)]],
    ["an Android app", [listing(REMOVED.storeId, "com.a", "android")]],
    ["no bundle ID", [listing(REMOVED.storeId, null)]],
  ])("does not trust Adjust when it lists %s", async (_name, listings) => {
    const { deps, saved } = setup({ adjustApps: () => Promise.resolve(listings) }, [REMOVED]);
    expect(await runAppBundleIds(deps)).toEqual({ saved: 0, unknown: [REMOVED.storeId] });
    expect(saved).toEqual([]);
  });
});
