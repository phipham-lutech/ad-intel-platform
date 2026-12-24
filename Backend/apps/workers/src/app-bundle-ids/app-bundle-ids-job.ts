import type { AdjustAppListing } from "@adintel/platform-clients";

export const APP_BUNDLE_IDS_JOB = "app-bundle-ids";

// Same rule as apps_bundle_id_check, plus a letter: an App Store number must never be stored as a bundle ID.
const BUNDLE_ID = /^(?=.*[A-Za-z])[A-Za-z0-9.-]+$/;

export interface AppWithoutBundleId {
  appId: string;
  storeId: string;
}

export interface BundleIdMatch extends AppWithoutBundleId {
  bundleId: string;
}

export interface BundleIdStore {
  iosAppsWithoutBundleId(): Promise<AppWithoutBundleId[]>;
  save(matches: readonly BundleIdMatch[]): Promise<number>;
}

export interface AppBundleIdsDeps {
  store: BundleIdStore;
  // Bundle ID by App Store number, from Apple.
  lookup: (appStoreIds: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  // The Apps of the connected Adjust account; an empty list when none is connected.
  adjustApps: () => Promise<readonly AdjustAppListing[]>;
  warn: (message: string, error: unknown) => void;
}

export interface AppBundleIdsResult {
  saved: number;
  // Store IDs neither source could name: the daily Cost Export returns bundle_id null for them until someone enters the bundle ID.
  unknown: string[];
}

// Two Adjust apps naming different bundle IDs for one App Store number say nothing we can trust.
export function bundleIdsFromAdjust(listings: readonly AdjustAppListing[]): Map<string, string> {
  const candidates = new Map<string, Set<string>>();
  for (const store of listings.flatMap((listing) => listing.stores)) {
    if (store.os !== "ios" || store.bundleId === null) continue;
    candidates.set(store.storeId, (candidates.get(store.storeId) ?? new Set<string>()).add(store.bundleId));
  }
  const found = new Map<string, string>();
  for (const [storeId, bundleIds] of candidates) {
    const [bundleId] = bundleIds;
    if (bundleIds.size === 1 && bundleId !== undefined) found.set(storeId, bundleId);
  }
  return found;
}

// Gives every iOS App without a bundle ID the one Apple lists for its App Store number, or else the one Adjust holds.
// A source that fails is skipped: the App stays without a bundle ID and the next run asks again.
export async function runAppBundleIds(deps: AppBundleIdsDeps): Promise<AppBundleIdsResult> {
  let missing = await deps.store.iosAppsWithoutBundleId();
  let saved = 0;
  const sources = [
    { name: "App Store", read: () => deps.lookup(missing.map((app) => app.storeId)) },
    { name: "Adjust", read: async () => bundleIdsFromAdjust(await deps.adjustApps()) },
  ];
  for (const source of sources) {
    if (missing.length === 0) break;
    let known: ReadonlyMap<string, string>;
    try {
      known = await source.read();
    } catch (error) {
      deps.warn(`${APP_BUNDLE_IDS_JOB}: ${source.name} could not be read`, error);
      continue;
    }
    const matches = missing.flatMap((app): BundleIdMatch[] => {
      const bundleId = known.get(app.storeId);
      return bundleId === undefined || !BUNDLE_ID.test(bundleId) ? [] : [{ ...app, bundleId }];
    });
    if (matches.length > 0) saved += await deps.store.save(matches);
    const named = new Set(matches.map((match) => match.appId));
    missing = missing.filter((app) => !named.has(app.appId));
  }
  return { saved, unknown: missing.map((app) => app.storeId) };
}
