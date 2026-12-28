import type {
  CredentialFailure,
  FxRateLookup,
  MetaAccountDirectory,
  MetaAdAccount,
  MetaCredentialLookup,
  MetaCredentialSource,
  PendingWatermark,
  WatermarkStore,
} from "../ports";

export class MemoryAccountDirectory implements MetaAccountDirectory {
  constructor(private readonly accounts: MetaAdAccount[]) {}

  find(externalId: string): Promise<MetaAdAccount | null> {
    return Promise.resolve(this.accounts.find((account) => account.externalId === externalId) ?? null);
  }
}

export class MemoryCredentialSource implements MetaCredentialSource {
  readonly failures: { credentialId: string; failure: CredentialFailure }[] = [];
  loads = 0;

  constructor(private readonly credentials: Map<string, MetaCredentialLookup>) {}

  load(credentialId: string): Promise<MetaCredentialLookup> {
    this.loads += 1;
    return Promise.resolve(this.credentials.get(credentialId) ?? { status: "unusable", reason: "missing" });
  }

  markFailed(credentialId: string, failure: CredentialFailure): Promise<void> {
    this.failures.push({ credentialId, failure });
    this.stop(credentialId);
    return Promise.resolve();
  }

  markUnreadable(credentialId: string): Promise<void> {
    this.stop(credentialId);
    return Promise.resolve();
  }

  private stop(credentialId: string): void {
    if (this.credentials.get(credentialId)?.status === "active") {
      this.credentials.set(credentialId, { status: "unusable", reason: "error" });
    }
  }
}

export class MemoryWatermarkStore implements WatermarkStore {
  readonly pending: PendingWatermark[] = [];

  markPending(input: PendingWatermark): Promise<void> {
    this.pending.push(input);
    return Promise.resolve();
  }
}

export class MemoryFxLookup implements FxRateLookup {
  constructor(private readonly rates: Set<string> = new Set()) {}

  hasOfficialRate(currency: string, date: string): Promise<boolean> {
    return Promise.resolve(this.rates.has(`${currency}|${date}`));
  }
}
