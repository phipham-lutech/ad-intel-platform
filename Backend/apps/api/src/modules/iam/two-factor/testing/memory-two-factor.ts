import { FACTOR_WINDOW_SECONDS, MAX_FACTOR_ATTEMPTS } from "../two-factor-store";

import type { MemoryUserRepository } from "../../auth/testing/memory-user-repository";
import type { StepUpStore } from "../../step-up/step-up.store";
import type { AttemptReservation, TwoFactorStore } from "../two-factor-store";
import type { TwoFactorRepository, TwoFactorState, TwoFactorStatus } from "../two-factor.repository";

export class MemoryTwoFactorRepository implements TwoFactorRepository {
  constructor(private readonly users: MemoryUserRepository) {}

  getStatus(userId: string): Promise<TwoFactorStatus | null> {
    const user = this.users.users.get(userId);
    if (user?.status !== "active") return Promise.resolve(null);
    return Promise.resolve({ enabled: user.totpEnabled, required: user.roleRequires2fa || this.users.require2faAll });
  }

  async getState(userId: string): Promise<TwoFactorState | null> {
    const status = await this.getStatus(userId);
    const user = this.users.users.get(userId);
    if (!status || !user) return null;
    return { ...status, secretEnc: user.totpSecretEnc, recoveryHashes: [...user.recoveryHashes] };
  }

  savePendingSecret(userId: string, secretEnc: string): Promise<boolean> {
    const user = this.users.users.get(userId);
    if (user?.status !== "active" || user.totpEnabled) return Promise.resolve(false);
    Object.assign(user, { totpSecretEnc: secretEnc, recoveryHashes: [] });
    return Promise.resolve(true);
  }

  enable(userId: string, secretEnc: string, recoveryHashes: string[]): Promise<boolean> {
    const user = this.users.users.get(userId);
    if (user?.status !== "active" || user.totpEnabled || user.totpSecretEnc !== secretEnc)
      return Promise.resolve(false);
    Object.assign(user, { totpEnabled: true, recoveryHashes: [...recoveryHashes] });
    return Promise.resolve(true);
  }

  disable(userId: string): Promise<boolean> {
    const user = this.users.users.get(userId);
    if (!user?.totpEnabled) return Promise.resolve(false);
    Object.assign(user, { totpEnabled: false, totpSecretEnc: null, recoveryHashes: [] });
    return Promise.resolve(true);
  }

  consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
    const user = this.users.users.get(userId);
    if (!user?.totpEnabled || !user.recoveryHashes.includes(codeHash)) return Promise.resolve(false);
    user.recoveryHashes = user.recoveryHashes.filter((hash) => hash !== codeHash);
    return Promise.resolve(true);
  }
}

export class MemoryTwoFactorStore implements TwoFactorStore {
  private readonly steps = new Set<string>();
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number) {}

  claimStep(userId: string, step: number): Promise<boolean> {
    const key = `${userId}:${String(step)}`;
    if (this.steps.has(key)) return Promise.resolve(false);
    this.steps.add(key);
    return Promise.resolve(true);
  }

  reserveAttempt(userId: string): Promise<AttemptReservation> {
    const current = this.attempts.get(userId);
    const entry =
      current && current.resetAt > this.now()
        ? current
        : { count: 0, resetAt: this.now() + FACTOR_WINDOW_SECONDS * 1000 };
    entry.count += 1;
    this.attempts.set(userId, entry);
    return Promise.resolve(
      entry.count <= MAX_FACTOR_ATTEMPTS ? { allowed: true } : { allowed: false, retryAt: new Date(entry.resetAt) },
    );
  }

  clearAttempts(userId: string): Promise<void> {
    this.attempts.delete(userId);
    return Promise.resolve();
  }
}

export class MemoryStepUpStore implements StepUpStore {
  private readonly grants = new Map<string, Date>();

  grant(sessionId: string, expiresAt: Date): Promise<void> {
    this.grants.set(sessionId, expiresAt);
    return Promise.resolve();
  }

  get(sessionId: string): Promise<Date | null> {
    return Promise.resolve(this.grants.get(sessionId) ?? null);
  }
}
