export const TWO_FACTOR_REPOSITORY = Symbol("TWO_FACTOR_REPOSITORY");

export interface TwoFactorStatus {
  enabled: boolean;
  required: boolean;
}

export interface TwoFactorState extends TwoFactorStatus {
  secretEnc: string | null;
  recoveryHashes: string[];
}

// Every method that changes state is a single conditional write, so parallel requests cannot both succeed.
export interface TwoFactorRepository {
  getStatus(userId: string): Promise<TwoFactorStatus | null>;
  getState(userId: string): Promise<TwoFactorState | null>;
  savePendingSecret(userId: string, secretEnc: string, now: Date): Promise<boolean>;
  enable(userId: string, secretEnc: string, recoveryHashes: string[], now: Date): Promise<boolean>;
  disable(userId: string, now: Date): Promise<boolean>;
  consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean>;
}
