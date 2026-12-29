import { openAdjustToken } from "../pullers/adjust";
import { openAdsManagementSecret } from "../pullers/ads-management";
import { openMetaSecret } from "../pullers/meta/sql-ports";

import type { StoredCredential } from "./credential-check-job";

function succeeds(open: () => unknown): boolean {
  try {
    open();
    return true;
  } catch {
    return false;
  }
}

// Asks each puller's own reader, so a secret counts as readable here exactly when its pull could use it. Google and
// TikTok tell a secret that does not decrypt from one of the wrong shape and give the second a code of its own, so only
// the decryption is tried for them.
export function secretReader(
  decrypt: (stored: string) => string,
): (credential: Pick<StoredCredential, "platform" | "secretEnc" | "meta">) => boolean {
  return ({ platform, secretEnc, meta }) => {
    switch (platform) {
      case "meta":
        return succeeds(() => openMetaSecret(decrypt, secretEnc, meta));
      case "adjust":
        return openAdjustToken(decrypt, secretEnc) !== null;
      case "ads_management":
        return openAdsManagementSecret(decrypt, secretEnc) !== null;
      default:
        return succeeds(() => decrypt(secretEnc));
    }
  };
}
