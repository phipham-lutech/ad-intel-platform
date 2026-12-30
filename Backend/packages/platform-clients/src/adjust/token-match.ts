import type { AdjustAppListing, AdjustAppOs } from "./apps";

export interface UnmappedApp {
  appId: string;
  storeId: string;
  os: AdjustAppOs;
}

export interface AdjustTokenMatch {
  appId: string;
  appToken: string;
}

export interface AdjustTokenChoice {
  appId: string;
  appTokens: string[];
}

export interface AdjustMatchResult {
  matched: AdjustTokenMatch[];
  // Several Adjust apps share the Store ID, or several of our Apps reach the same token: an admin picks.
  ambiguous: AdjustTokenChoice[];
  // No Adjust app is set up for that Store ID and OS.
  missing: string[];
}

function keyOf(os: AdjustAppOs, id: string): string {
  return `${os}\u0000${id}`;
}

// An iOS store lists the App Store number and the bundle id, so an App matches on either of them.
function tokensByStore(listings: readonly AdjustAppListing[], taken: ReadonlySet<string>): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const listing of listings) {
    if (taken.has(listing.appToken)) continue;
    for (const store of listing.stores) {
      for (const id of [store.storeId, store.bundleId]) {
        if (id === null) continue;
        const key = keyOf(store.os, id);
        const tokens = index.get(key) ?? new Set<string>();
        tokens.add(listing.appToken);
        index.set(key, tokens);
      }
    }
  }
  return index;
}

// Gives an App the Adjust app token whose configured store has the same Store ID and OS. Never guesses: a token another
// App already holds is not offered, and a Store ID with several tokens is left to an admin.
export function matchAdjustTokens(
  apps: readonly UnmappedApp[],
  listings: readonly AdjustAppListing[],
  taken: ReadonlySet<string>,
): AdjustMatchResult {
  const index = tokensByStore(listings, taken);
  const result: AdjustMatchResult = { matched: [], ambiguous: [], missing: [] };
  const claims = new Map<string, string[]>();
  for (const app of apps) {
    const tokens = [...(index.get(keyOf(app.os, app.storeId)) ?? [])];
    const [token] = tokens;
    if (token === undefined) {
      result.missing.push(app.appId);
    } else if (tokens.length > 1) {
      result.ambiguous.push({ appId: app.appId, appTokens: tokens });
    } else {
      claims.set(token, [...(claims.get(token) ?? []), app.appId]);
    }
  }
  for (const [appToken, appIds] of claims) {
    const [appId] = appIds;
    if (appIds.length === 1 && appId !== undefined) result.matched.push({ appId, appToken });
    else result.ambiguous.push(...appIds.map((id) => ({ appId: id, appTokens: [appToken] })));
  }
  return result;
}
