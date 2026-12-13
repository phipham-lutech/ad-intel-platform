export const TWO_FACTOR_OPTIONS = Symbol("TWO_FACTOR_OPTIONS");

export interface TwoFactorOptions {
  encryptionKey: Buffer | null;
}
