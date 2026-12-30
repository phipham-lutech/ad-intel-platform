import { createCredentialProbe } from "./probes";
import { credentialRecoveryHandlers } from "./recover";
import { PgRecoveryStore } from "./store";

import type { QueueWorkerHandlers } from "../runtime/worker-runtime";
import type { FetchLike } from "@adintel/platform-clients";
import type { Pool } from "pg";

export { CREDENTIAL_RECOVERY_QUEUE } from "./recover";

export interface CredentialRecoveryWiring {
  pool: Pool;
  encryptionKey: string;
  info: (message: string) => void;
  fetch?: FetchLike;
}

export function liveCredentialRecovery(wiring: CredentialRecoveryWiring): QueueWorkerHandlers {
  const { pool, encryptionKey, info, fetch } = wiring;
  return credentialRecoveryHandlers({
    store: new PgRecoveryStore(pool),
    probe: createCredentialProbe({ encryptionKey, ...(fetch === undefined ? {} : { fetch }) }),
    info,
  });
}
