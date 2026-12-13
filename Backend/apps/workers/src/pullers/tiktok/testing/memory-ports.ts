import type {
  CredentialRegistry,
  PendingWatermark,
  TiktokAccount,
  TiktokAccountDirectory,
  WatermarkStore,
} from "../ports";

export class MemoryAccounts implements TiktokAccountDirectory {
  constructor(private readonly accounts: ReadonlyMap<string, TiktokAccount>) {}

  find(advertiserId: string): Promise<TiktokAccount | null> {
    return Promise.resolve(this.accounts.get(advertiserId) ?? null);
  }
}

export class MemoryCredentials implements CredentialRegistry {
  readonly errors: { credentialId: string; reason: string }[] = [];

  constructor(private readonly log: string[] = []) {}

  markError(credentialId: string, reason: string): Promise<void> {
    this.errors.push({ credentialId, reason });
    this.log.push(`credential-error:${credentialId}`);
    return Promise.resolve();
  }
}

export class MemoryWatermarks implements WatermarkStore {
  readonly pending: PendingWatermark[] = [];

  constructor(private readonly log: string[] = []) {}

  markPending(entry: PendingWatermark): Promise<void> {
    this.pending.push(entry);
    this.log.push(`pending:${entry.kind}:${entry.reportingDate}`);
    return Promise.resolve();
  }
}
