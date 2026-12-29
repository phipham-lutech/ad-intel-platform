import { runCredentialCheck, type CredentialCheckDeps, type CredentialCheckResult } from "./credential-check-job";
import { PgCredentialCheckStore } from "./pg-credential-check-store";
import { secretReader } from "./readable";

import type { Pool } from "pg";

export { CREDENTIAL_CHECK_QUEUE } from "./credential-check-job";

export function liveCredentialCheckTick(
  pool: Pool,
  decrypt: (stored: string) => string,
  logger: CredentialCheckDeps["logger"],
): () => Promise<CredentialCheckResult> {
  const deps = { store: new PgCredentialCheckStore(pool), readable: secretReader(decrypt), logger };
  return () => runCredentialCheck(deps);
}
