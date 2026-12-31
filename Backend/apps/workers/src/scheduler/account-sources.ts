import {
  type AdAccountListing,
  type FetchLike,
  GoogleAdsClient,
  GoogleTokenProvider,
  GraphApiClient,
  listGoogleAdAccounts,
  listMetaAdAccounts,
  listTiktokAdAccounts,
  normalizeCustomerId,
  SecretCipher,
  TiktokClient,
} from "@adintel/platform-clients";
import { z } from "zod";

import { readGoogleAccess } from "../pullers/google/credential";
import { openMetaSecret } from "../pullers/meta/sql-ports";
import { asCredential } from "../runtime/credential-requests";
import { openSecret, tiktokSecretSchema } from "../runtime/stored-secret";

import type { AccountDiscoverySource, AccountDiscoverySources } from "./discovery";
import type { AccountListing, DiscoveryCredential } from "./types";

export interface AccountSourceOptions {
  encryptionKey: string;
  fetch: FetchLike;
}

// The MCC the admin typed. Only the login MCC above it was stored before 2026-12-22, and that one may hold more.
const managerSchema = z.looseObject({ manager_customer_id: z.union([z.string(), z.number()]) });

function managerOf(meta: Record<string, unknown>): string | null {
  const parsed = managerSchema.safeParse(meta);
  return parsed.success ? normalizeCustomerId(String(parsed.data.manager_customer_id)) : null;
}

// The listing names no Spend: null leaves the untracked_account alerts as they are.
function listingOf(listing: AdAccountListing, exact: boolean): AccountListing {
  return {
    accounts: listing.accounts.map((account) => ({ ...account, recentSpend: null })),
    listedIds: listing.listedIds,
    exact,
  };
}

// Lists the Ad Accounts of a stored credential with the calls the api makes when the credential is saved, so both read
// a status the same way.
export function createAccountSources(options: AccountSourceOptions): AccountDiscoverySources {
  const cipher = new SecretCipher(options.encryptionKey);
  const decrypt = (stored: string): string => cipher.decrypt(stored);
  const graph = new GraphApiClient({ fetch: options.fetch });
  const tiktok = new TiktokClient({ fetch: options.fetch });
  const tokens = new GoogleTokenProvider(options.fetch);

  const sourceOf = (list: (credential: DiscoveryCredential) => Promise<AccountListing>): AccountDiscoverySource => ({
    listAccounts: (credential) => asCredential(credential.id, () => list(credential)),
  });

  return {
    meta: sourceOf(async ({ secretEnc, meta }) =>
      listingOf(await listMetaAdAccounts(graph, openMetaSecret(decrypt, secretEnc, meta)), true),
    ),
    google: sourceOf(async ({ id, secretEnc, meta }) => {
      const access = readGoogleAccess({ id, status: "active", secretEnc, meta }, cipher);
      const manager = managerOf(meta);
      const login = access.loginCustomerId ?? manager;
      if (login === null) throw new Error("the credential has no MCC to list");
      const ads = new GoogleAdsClient({
        tokens,
        fetch: options.fetch,
        ...(access.developerToken === null ? {} : { developerToken: access.developerToken }),
      });
      const listing = await listGoogleAdAccounts(ads, {
        organizationId: id,
        key: access.key,
        managerCustomerId: manager ?? login,
        loginCustomerId: login,
      });
      return listingOf(listing, manager !== null);
    }),
    tiktok: sourceOf(async ({ secretEnc }) => {
      const secret = openSecret(tiktokSecretSchema, decrypt(secretEnc));
      const app = { appId: secret.app_id, secret: secret.app_secret };
      return listingOf(await listTiktokAdAccounts(tiktok, app, secret.access_token), true);
    }),
  };
}
