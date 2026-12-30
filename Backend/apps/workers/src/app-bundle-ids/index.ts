import { AdjustClient, AppStoreLookupClient, type FetchLike } from "@adintel/platform-clients";

import { PgBundleIdStore } from "./pg-bundle-id-store";

import type { AppBundleIdsDeps } from "./app-bundle-ids-job";
import type { AdjustCredentialStore } from "../pullers/adjust";
import type { Pool } from "pg";

export { APP_BUNDLE_IDS_JOB, runAppBundleIds } from "./app-bundle-ids-job";
export type { AppBundleIdsDeps, AppBundleIdsResult } from "./app-bundle-ids-job";
export { PgBundleIdStore } from "./pg-bundle-id-store";

export function liveAppBundleIdsDeps(
  pool: Pool,
  credentials: Pick<AdjustCredentialStore, "activeToken">,
  warn: AppBundleIdsDeps["warn"],
  adjustFetch?: FetchLike,
): AppBundleIdsDeps {
  const appStore = new AppStoreLookupClient();
  const adjust = new AdjustClient(adjustFetch === undefined ? {} : { fetch: adjustFetch });
  return {
    store: new PgBundleIdStore(pool),
    lookup: (appStoreIds) => appStore.bundleIds(appStoreIds),
    adjustApps: async () => {
      const token = await credentials.activeToken();
      return token === null ? [] : adjust.listApps(token);
    },
    warn,
  };
}
