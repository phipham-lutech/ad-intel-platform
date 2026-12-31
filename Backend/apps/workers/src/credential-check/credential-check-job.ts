export const CREDENTIAL_CHECK_QUEUE = "credential-check";

export const SECRET_UNREADABLE = "SECRET_UNREADABLE";

export interface StoredCredential {
  id: string;
  platform: string;
  secretEnc: string;
  meta: Record<string, unknown>;
  status: "active" | "error";
  errorCode: string | null;
}

export interface CredentialCheckStore {
  // Every credential that is not turned off.
  list(): Promise<StoredCredential[]>;
  // Both change nothing when the status or the secret changed since list(), and answer whether they did.
  markUnreadable(credential: StoredCredential): Promise<boolean>;
  clearUnreadable(credential: StoredCredential): Promise<boolean>;
  // Leaves one open credential_error alert for every credential in error, one open ai_key_error alert for every
  // provider whose enabled AI keys are all in error, and none for the others.
  syncAlerts(): Promise<void>;
}

export interface CredentialCheckDeps {
  store: CredentialCheckStore;
  readable: (credential: StoredCredential) => boolean;
  logger: { info: (message: string) => void; warn: (message: string) => void };
}

export interface CredentialCheckResult {
  checked: number;
  unreadable: number;
  recovered: number;
}

// Finds a stored secret the workers cannot read before a pull needs it, and takes the mark back once they can again,
// for example after CREDENTIAL_ENCRYPTION_KEY is corrected. It calls no platform: what a platform says about a
// credential is left to the pulls, and an error with any other code is not touched here.
export async function runCredentialCheck(deps: CredentialCheckDeps): Promise<CredentialCheckResult> {
  const credentials = await deps.store.list();
  let unreadable = 0;
  let recovered = 0;
  for (const credential of credentials) {
    const readable = deps.readable(credential);
    const name = `${credential.platform} credential ${credential.id}`;
    if (!readable && credential.status === "active" && (await deps.store.markUnreadable(credential))) {
      unreadable += 1;
      deps.logger.warn(
        `${CREDENTIAL_CHECK_QUEUE}: the stored secret of ${name} cannot be read, its status is now error`,
      );
    }
    if (readable && credential.errorCode === SECRET_UNREADABLE && credential.status === "error") {
      if (await deps.store.clearUnreadable(credential)) {
        recovered += 1;
        deps.logger.info(`${CREDENTIAL_CHECK_QUEUE}: the stored secret of ${name} can be read again, it is active`);
      }
    }
  }
  await deps.store.syncAlerts();
  return { checked: credentials.length, unreadable, recovered };
}
