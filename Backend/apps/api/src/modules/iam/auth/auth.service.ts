import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";

import { AUTH_OPTIONS } from "./auth.config";
import { authErrors } from "./auth.errors";
import { changePasswordSchema, loginSchema, parseBody, setAvatarSchema } from "./auth.schemas";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "./password";
import { newCsrfToken, SESSION_STORE } from "./session/session-store";
import { USER_REPOSITORY } from "./users/user-repository";
import { StepUpService } from "../step-up/step-up.service";
import { TwoFactorService } from "../two-factor/two-factor.service";

import type { AuthOptions } from "./auth.config";
import type { AuthContext } from "./http";
import type { SessionStore } from "./session/session-store";
import type { LockState, UserProfile, UserRepository } from "./users/user-repository";
import type { Session } from "../../../openapi/contract/auth.contract";

type Plain<T> = T extends (infer U)[] ? Plain<U>[] : T extends object ? { [K in keyof T]: Plain<T[K]> } : T;

export type SessionBody = Plain<Session>;

export interface LoginResult {
  sessionId: string;
  session: SessionBody;
}

function toSession(profile: UserProfile, csrfToken: string, stepUpExpiresAt: Date | null = null): SessionBody {
  return {
    user: {
      id: profile.id,
      email: profile.email,
      display_name: profile.displayName,
      avatar: profile.avatar,
      roles: [profile.roleCode],
      is_super_admin: profile.superAdmin,
      permissions: profile.permissions,
      app_scope: { all: profile.allApps, app_ids: profile.appIds },
      two_factor_enabled: profile.totpEnabled,
      two_factor_required: profile.twoFactorRequired,
      step_up_expires_at: stepUpExpiresAt === null ? null : stepUpExpiresAt.toISOString(),
    },
    csrf_token: csrfToken,
  };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(SESSION_STORE) private readonly sessions: SessionStore,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
    private readonly twoFactor: TwoFactorService,
    private readonly stepUp: StepUpService,
  ) {}

  async login(body: unknown, previousSessionId: string | undefined): Promise<LoginResult> {
    const input = parseBody(loginSchema, body);
    const now = this.options.now();
    const credentials = await this.users.findCredentialsByEmail(input.email);
    if (!credentials) {
      await verifyAgainstDummy(input.password);
      this.logger.warn("login rejected: unknown account");
      throw authErrors.invalidCredentials();
    }
    await this.reserveAttempt(credentials.id, now);

    const passwordOk = await verifyPassword(input.password, credentials.passwordHash);
    if (!passwordOk) throw await this.rejectFailedAttempt(credentials.id, now, authErrors.invalidCredentials());
    const active = credentials.status === "active";
    const secondFactorGiven = input.totp_code !== undefined || input.recovery_code !== undefined;
    if (active && credentials.totpEnabled && secondFactorGiven) {
      const outcome = await this.twoFactor.verifyLoginFactor(credentials.id, {
        totpCode: input.totp_code,
        recoveryCode: input.recovery_code,
      });
      if (outcome !== "valid") {
        const fallback =
          outcome === "invalid_totp" ? authErrors.invalidTotp(HttpStatus.UNAUTHORIZED) : authErrors.invalidRecovery();
        throw await this.rejectFailedAttempt(credentials.id, now, fallback);
      }
    }
    const secondFactorOk = !credentials.totpEnabled || secondFactorGiven;
    const profile = active && secondFactorOk ? await this.users.loadProfile(credentials.id) : null;
    this.assertUnlocked(await this.users.recordCorrectPassword(credentials.id, now, profile !== null));
    if (!active) {
      this.logger.warn(`login rejected: disabled account ${credentials.id}`);
      throw authErrors.invalidCredentials();
    }
    if (!secondFactorOk) throw authErrors.twoFactorRequired();
    if (!profile) throw authErrors.invalidCredentials();
    if (previousSessionId !== undefined) await this.sessions.destroy(previousSessionId);
    const csrfToken = newCsrfToken();
    const sessionId = await this.sessions.create({
      userId: credentials.id,
      csrfToken,
      createdAt: now.toISOString(),
    });
    this.logger.log(`login succeeded: user ${credentials.id}`);
    return { sessionId, session: toSession(profile, csrfToken) };
  }

  async logout(auth: AuthContext): Promise<void> {
    await this.sessions.destroy(auth.sessionId);
  }

  async me(auth: AuthContext): Promise<SessionBody> {
    const profile = await this.users.loadProfile(auth.userId);
    if (!profile) {
      await this.sessions.destroy(auth.sessionId);
      throw authErrors.unauthenticated();
    }
    return toSession(profile, auth.csrfToken, await this.stepUp.activeUntil(auth.sessionId));
  }

  async changePassword(auth: AuthContext, body: unknown): Promise<void> {
    const input = parseBody(changePasswordSchema, body);
    if (input.new_password === input.current_password) throw authErrors.passwordUnchanged();
    const now = this.options.now();
    const credentials = await this.users.findCredentialsById(auth.userId);
    if (credentials?.status !== "active") {
      await this.sessions.destroy(auth.sessionId);
      throw authErrors.unauthenticated();
    }
    await this.reserveAttempt(credentials.id, now);

    const currentOk = await verifyPassword(input.current_password, credentials.passwordHash);
    if (!currentOk) throw await this.rejectFailedAttempt(credentials.id, now, authErrors.currentPasswordInvalid());

    const passwordHash = await hashPassword(input.new_password, this.options.scryptParams);
    this.assertUnlocked(await this.users.updatePassword(credentials.id, passwordHash, now));
    await this.sessions.destroyAllForUser(credentials.id, auth.sessionId);
    this.logger.log(`password changed: user ${credentials.id}`);
  }

  async setAvatar(auth: AuthContext, body: unknown): Promise<void> {
    const input = parseBody(setAvatarSchema, body);
    await this.users.updateAvatar(auth.userId, input.avatar, this.options.now());
  }

  private async reserveAttempt(userId: string, now: Date): Promise<void> {
    const state = await this.users.beginPasswordAttempt(userId, now);
    if (state.locked) {
      this.logger.warn(`attempt refused while locked: user ${userId}`);
      throw authErrors.locked(state.lockedUntil);
    }
  }

  private assertUnlocked(state: LockState): void {
    if (state.locked) throw authErrors.locked(state.lockedUntil);
  }

  private async rejectFailedAttempt(userId: string, now: Date, fallback: Error): Promise<Error> {
    const outcome = await this.users.recordFailedLogin(userId, now);
    if (outcome.lockedUntil !== null && outcome.lockedUntil > now) {
      this.logger.warn(`account locked after ${String(outcome.failedCount)} failed attempts: user ${userId}`);
      return authErrors.locked(outcome.lockedUntil);
    }
    this.logger.warn(`failed attempt ${String(outcome.failedCount)}: user ${userId}`);
    return fallback;
  }
}
