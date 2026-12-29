import type { FailedCredential, RecoveryStore } from "./store";
import type { QueueName } from "../runtime/queue-registry";
import type { QueueWorkerHandlers } from "../runtime/worker-runtime";

export const CREDENTIAL_RECOVERY_QUEUE = "credential-recovery" satisfies QueueName;

// Resolves when the platform accepts the credential and throws in every other case, a platform that is down included.
export type CredentialProbe = (credential: FailedCredential) => Promise<void>;

export interface RecoveryDeps {
  store: RecoveryStore;
  probe: CredentialProbe;
  info: (message: string) => void;
}

export interface RecoveryReport {
  recovered: string[];
  stillFailing: string[];
}

const nameOf = ({ platform, id, errorCode }: FailedCredential): string =>
  `${platform} credential ${id} (${errorCode ?? "no error code"})`;

// One refusal marks a credential `error`, and every Ad Account on it leaves the pulls, the gap scans and the backfills.
// A refusal can be temporary, so each marked credential is asked again and goes back to `active` once its platform
// accepts it. The gap scans then fill the hours that were missed. A disabled credential is an admin's choice and stays.
export async function recoverCredentials({ store, probe, info }: RecoveryDeps): Promise<RecoveryReport> {
  const report: RecoveryReport = { recovered: [], stillFailing: [] };
  const recoverOne = async (credential: FailedCredential): Promise<void> => {
    try {
      await probe(credential);
    } catch (error) {
      report.stillFailing.push(credential.id);
      info(`${nameOf(credential)} still does not work: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (await store.reactivate(credential)) {
      report.recovered.push(credential.id);
      info(`${nameOf(credential)} is accepted again and was set back to active`);
    }
  };
  await Promise.all((await store.failed()).map(recoverOne));
  return report;
}

export function credentialRecoveryHandlers(deps: RecoveryDeps): QueueWorkerHandlers {
  return { tick: () => recoverCredentials(deps) };
}
