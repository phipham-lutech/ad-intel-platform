import { AdjustPlatformError } from "@adintel/platform-clients";

import { createAdjustAppSync } from "./app-sync";

import type { AdjustTokenMatch, UnmappedApp } from "./app-match";
import type { AdjustTokenStore } from "./ports";
import type { AdjustAppListing } from "@adintel/platform-clients";

class MemoryTokenStore implements AdjustTokenStore {
  saved: AdjustTokenMatch[] = [];

  constructor(
    private readonly apps: UnmappedApp[],
    private readonly held: string[] = [],
  ) {}

  unmappedApps(): Promise<UnmappedApp[]> {
    return Promise.resolve(this.apps);
  }

  heldTokens(): Promise<Set<string>> {
    return Promise.resolve(new Set(this.held));
  }

  saveMatches(matches: readonly AdjustTokenMatch[]): Promise<number> {
    this.saved.push(...matches);
    return Promise.resolve(matches.length);
  }
}

const GAME: UnmappedApp = { appId: "app-game", storeId: "com.example.game", os: "android" };
const NEW_APP: UnmappedApp = { appId: "app-new", storeId: "com.example.new", os: "android" };
const LISTINGS: AdjustAppListing[] = [
  { appToken: "tokgame", name: "Game", stores: [{ os: "android", storeId: "com.example.game", bundleId: null }] },
];

function clientReturning(listings: AdjustAppListing[]) {
  return { listApps: jest.fn((token: string) => Promise.resolve(token === "" ? [] : listings)) };
}

describe("createAdjustAppSync", () => {
  it("saves the matched tokens and counts the Apps left without one", async () => {
    const store = new MemoryTokenStore([GAME, NEW_APP]);
    const client = clientReturning(LISTINGS);
    const sync = createAdjustAppSync({ store, client });
    expect(await sync("api-token")).toEqual({ status: "synced", matched: 1, ambiguous: 0, missing: 1 });
    expect(client.listApps).toHaveBeenCalledWith("api-token");
    expect(store.saved).toEqual([{ appId: "app-game", appToken: "tokgame" }]);
  });

  it("does not call Adjust when every App has a token", async () => {
    const client = clientReturning(LISTINGS);
    const sync = createAdjustAppSync({ store: new MemoryTokenStore([]), client });
    expect(await sync("api-token")).toEqual({ status: "skipped", reason: "all-mapped" });
    expect(client.listApps).not.toHaveBeenCalled();
  });

  it("does not offer a token another App holds", async () => {
    const store = new MemoryTokenStore([GAME], ["tokgame"]);
    const sync = createAdjustAppSync({ store, client: clientReturning(LISTINGS) });
    expect(await sync("api-token")).toEqual({ status: "synced", matched: 0, ambiguous: 0, missing: 1 });
    expect(store.saved).toEqual([]);
  });

  it("reports an Adjust failure instead of throwing, so the tick still runs", async () => {
    const client = {
      listApps: jest.fn(() => Promise.reject(new AdjustPlatformError("ADJUST_RATE_LIMITED", { httpStatus: 429 }))),
    };
    const sync = createAdjustAppSync({ store: new MemoryTokenStore([GAME]), client });
    expect(await sync("api-token")).toEqual({ status: "failed", reason: "ADJUST_RATE_LIMITED" });
  });
});
