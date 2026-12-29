import type {
  FailedLoginResult,
  LockState,
  UserCredentials,
  UserProfile,
  UserRepository,
} from "../users/user-repository";

export interface MemoryUser extends UserCredentials {
  email: string;
  displayName: string;
  avatar: string | null;
  roleCode: string;
  permissions: string[];
  failedCount: number;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
  totpSecretEnc: string | null;
  recoveryHashes: string[];
  roleRequires2fa: boolean;
}

export interface MemoryPolicy {
  maxFailed: number;
  lockoutMinutes: number;
}

export class MemoryUserRepository implements UserRepository {
  readonly users = new Map<string, MemoryUser>();
  require2faAll = false;

  constructor(private readonly policy: MemoryPolicy = { maxFailed: 5, lockoutMinutes: 15 }) {}

  add(user: Partial<MemoryUser> & Pick<MemoryUser, "id" | "email" | "passwordHash">): MemoryUser {
    const full: MemoryUser = {
      status: "active",
      lockedUntil: null,
      totpEnabled: false,
      displayName: "Test User",
      avatar: null,
      roleCode: "analyst",
      permissions: ["overview.view"],
      failedCount: 0,
      lastLoginAt: null,
      passwordChangedAt: null,
      totpSecretEnc: null,
      recoveryHashes: [],
      roleRequires2fa: false,
      ...user,
    };
    this.users.set(full.id, full);
    return full;
  }

  findCredentialsByEmail(email: string): Promise<UserCredentials | null> {
    const user = [...this.users.values()].find((candidate) => candidate.email === email);
    return Promise.resolve(user ?? null);
  }

  findCredentialsById(userId: string): Promise<UserCredentials | null> {
    return Promise.resolve(this.users.get(userId) ?? null);
  }

  beginPasswordAttempt(userId: string, now: Date): Promise<LockState> {
    const user = this.users.get(userId);
    if (!user) return Promise.reject(new Error("user not found"));
    if (user.lockedUntil !== null && user.lockedUntil > now) {
      return Promise.resolve({ locked: true, lockedUntil: user.lockedUntil });
    }
    if (user.lockedUntil !== null) {
      Object.assign(user, { failedCount: 1, lockedUntil: null });
      return Promise.resolve({ locked: false });
    }
    if (user.failedCount >= this.policy.maxFailed) {
      user.lockedUntil = this.lockEnd(now);
      return Promise.resolve({ locked: true, lockedUntil: user.lockedUntil });
    }
    user.failedCount += 1;
    return Promise.resolve({ locked: false });
  }

  recordFailedLogin(userId: string, now: Date): Promise<FailedLoginResult> {
    const user = this.users.get(userId);
    if (!user) return Promise.reject(new Error("user not found"));
    const lockActive = user.lockedUntil !== null && user.lockedUntil > now;
    if (!lockActive && user.failedCount >= this.policy.maxFailed) user.lockedUntil = this.lockEnd(now);
    return Promise.resolve({ failedCount: user.failedCount, lockedUntil: user.lockedUntil });
  }

  recordCorrectPassword(userId: string, now: Date, signedIn: boolean): Promise<LockState> {
    return this.clearUnlessLocked(userId, now, { failedCount: 0, ...(signedIn ? { lastLoginAt: now } : {}) });
  }

  updatePassword(userId: string, passwordHash: string, now: Date): Promise<LockState> {
    return this.clearUnlessLocked(userId, now, { passwordHash, passwordChangedAt: now, failedCount: 0 });
  }

  updateAvatar(userId: string, avatar: string | null): Promise<void> {
    const user = this.users.get(userId);
    if (user) user.avatar = avatar;
    return Promise.resolve();
  }

  loadProfile(userId: string): Promise<UserProfile | null> {
    const user = this.users.get(userId);
    if (user?.status !== "active") return Promise.resolve(null);
    return Promise.resolve({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatar: user.avatar,
      roleCode: user.roleCode,
      roleLevel: "member",
      permissions: user.permissions,
      allApps: true,
      appIds: [],
      totpEnabled: user.totpEnabled,
      twoFactorRequired: user.roleRequires2fa || this.require2faAll,
    });
  }

  private lockEnd(now: Date): Date {
    return new Date(now.getTime() + this.policy.lockoutMinutes * 60_000);
  }

  private clearUnlessLocked(userId: string, now: Date, changes: Partial<MemoryUser>): Promise<LockState> {
    const user = this.users.get(userId);
    if (!user) return Promise.reject(new Error("user not found"));
    if (user.lockedUntil !== null && user.lockedUntil > now) {
      return Promise.resolve({ locked: true, lockedUntil: user.lockedUntil });
    }
    Object.assign(user, { ...changes, lockedUntil: null });
    return Promise.resolve({ locked: false });
  }
}
