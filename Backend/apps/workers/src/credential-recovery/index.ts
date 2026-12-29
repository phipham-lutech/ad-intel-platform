import { createCredentialProbe } from "./probes";
import { credentialRecoveryHandlers } from "./recover";
import { PgRecoveryStore } from "./store";

import type { QueueWorkerHandlers } from "../runtime/worker-runtime";
import type { Pool } from "pg";

export { CREDENTIAL_RECOVERY_QUEUE } from "./recover";

export interface CredentialRecoveryWiring {
  pool: Pool;
  encryptionKey: string;
  info: (message: string) => void;
}

export function liveCredentialRecovery({ pool, encryptionKey, info }: CredentialRecoveryWiring): QueueWorkerHandlers {
  return credentialRecoveryHandlers({
    store: new PgRecoveryStore(pool),
    probe: createCredentialProbe({ encryptionKey }),
    info,
  });
}
