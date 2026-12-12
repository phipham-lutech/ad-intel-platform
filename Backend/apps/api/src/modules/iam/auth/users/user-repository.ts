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
  roleCode: string;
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

export interface UserRepository {
  findCredentialsByEmail(email: string): Promise<UserCredentials | null>;
  findCredentialsById(userId: string): Promise<UserCredentials | null>;
  recordFailedLogin(userId: string, now: Date): Promise<FailedLoginResult>;
  recordSuccessfulLogin(userId: string, now: Date): Promise<void>;
  updatePassword(userId: string, passwordHash: string, now: Date): Promise<void>;
  loadProfile(userId: string): Promise<UserProfile | null>;
}
