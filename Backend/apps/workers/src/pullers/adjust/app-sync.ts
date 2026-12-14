import { AdjustClient, AdjustPlatformError, type FetchLike } from "@adintel/platform-clients";

import { matchAdjustTokens } from "./app-match";

import type { AdjustTokenStore } from "./ports";

export type AppSyncOutcome =
  | { status: "synced"; matched: number; ambiguous: number; missing: number }
  | { status: "skipped"; reason: "all-mapped" }
  | { status: "failed"; reason: string };

export interface AdjustAppSyncDeps {
  store: AdjustTokenStore;
  client?: Pick<AdjustClient, "listApps">;
  fetch?: FetchLike;
}

// FR-CON-02 without the typing: before each tick, Apps with no Adjust app token get the one Adjust lists for their
// Store ID and OS. Adjust failing only skips the matching; the pulls of the Apps already mapped still run.
export function createAdjustAppSync(deps: AdjustAppSyncDeps): (apiToken: string) => Promise<AppSyncOutcome> {
  const client = deps.client ?? new AdjustClient(deps.fetch === undefined ? {} : { fetch: deps.fetch });
  return async (apiToken) => {
    const apps = await deps.store.unmappedApps();
    if (apps.length === 0) {
      return { status: "skipped", reason: "all-mapped" };
    }
    let listings;
    try {
      listings = await client.listApps(apiToken);
    } catch (error) {
      if (error instanceof AdjustPlatformError) return { status: "failed", reason: error.reason };
      throw error;
    }
    const result = matchAdjustTokens(apps, listings, await deps.store.heldTokens());
    const saved = result.matched.length === 0 ? 0 : await deps.store.saveMatches(result.matched);
    return { status: "synced", matched: saved, ambiguous: result.ambiguous.length, missing: result.missing.length };
  };
}
