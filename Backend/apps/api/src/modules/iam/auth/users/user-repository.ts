import type { RoleLevel } from "@adintel/shared";

export const USER_REPOSITORY = Symbol("USER_REPOSITORY");

export interface UserCredentials {
  id: string;
  passwordHash: string;
  status: "active" | "disabled";
  lockedUntil: Date | null;
  totpEnabled: boolean;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  avatar: string | null;
  roleCode: string;
  roleLevel: RoleLevel;
  permissions: string[];
  allApps: boolean;
  appIds: string[];
  totpEnabled: boolean;
  twoFactorRequired: boolean;
}

export interface FailedLoginResult {
  failedCount: number;
  lockedUntil: Date | null;
}

// Result of an atomic read-and-write on the lock; locked means nothing was changed.
export type LockState = { locked: false } | { locked: true; lockedUntil: Date };

// Password attempts are reserved before verification so that parallel requests cannot exceed the policy:
// beginPasswordAttempt counts the attempt up front, a wrong password then calls recordFailedLogin to apply the lock,
// a correct one calls recordCorrectPassword (or updatePassword) which clears the counter only if no lock is active.
export interface UserRepository {
  findCredentialsByEmail(email: string): Promise<UserCredentials | null>;
  findCredentialsById(userId: string): Promise<UserCredentials | null>;
  beginPasswordAttempt(userId: string, now: Date): Promise<LockState>;
  recordFailedLogin(userId: string, now: Date): Promise<FailedLoginResult>;
  recordCorrectPassword(userId: string, now: Date, signedIn: boolean): Promise<LockState>;
  updatePassword(userId: string, passwordHash: string, now: Date): Promise<LockState>;
  updateAvatar(userId: string, avatar: string | null, now: Date): Promise<void>;
  loadProfile(userId: string): Promise<UserProfile | null>;
}
