import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";

import { generateRecoveryCodes, hashRecoveryCode } from "./recovery-codes";
import { openSecret, sealSecret } from "./secret-box";
import { base32Encode, generateTotpSecret, otpauthUrl, verifyTotp } from "./totp";
import { TWO_FACTOR_STORE } from "./two-factor-store";
import { TWO_FACTOR_OPTIONS } from "./two-factor.config";
import { TWO_FACTOR_REPOSITORY } from "./two-factor.repository";
import { totpCodeSchema } from "./two-factor.schemas";
import { AUTH_OPTIONS } from "../auth/auth.config";
import { authErrors } from "../auth/auth.errors";
import { parseBody } from "../auth/auth.schemas";
import { SESSION_STORE } from "../auth/session/session-store";
import { USER_REPOSITORY } from "../auth/users/user-repository";

import type { TwoFactorStore } from "./two-factor-store";
import type { TwoFactorOptions } from "./two-factor.config";
import type { TwoFactorRepository, TwoFactorState } from "./two-factor.repository";
import type { AuthOptions } from "../auth/auth.config";
import type { AuthContext } from "../auth/http";
import type { SessionStore } from "../auth/session/session-store";
import type { UserRepository } from "../auth/users/user-repository";

export interface TwoFactorSetupBody {
  secret: string;
  otpauth_url: string;
}

export interface RecoveryCodesBody {
  recovery_codes: string[];
}

export interface LoginFactor {
  totpCode?: string | undefined;
  recoveryCode?: string | undefined;
}

@Injectable()
export class TwoFactorService {
  private readonly logger = new Logger(TwoFactorService.name);

  constructor(
    @Inject(TWO_FACTOR_REPOSITORY) private readonly repository: TwoFactorRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(SESSION_STORE) private readonly sessions: SessionStore,
    @Inject(TWO_FACTOR_STORE) private readonly store: TwoFactorStore,
    @Inject(TWO_FACTOR_OPTIONS) private readonly twoFactor: TwoFactorOptions,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
  ) {}

  async setup(auth: AuthContext): Promise<TwoFactorSetupBody> {
    const key = this.requireKey();
    const state = await this.loadState(auth);
    if (state.enabled) throw authErrors.twoFactorAlreadyEnabled();
    const profile = await this.users.loadProfile(auth.userId);
    if (!profile) throw await this.dropSession(auth);

    const secret = generateTotpSecret();
    const saved = await this.repository.savePendingSecret(
      auth.userId,
      sealSecret(key, auth.userId, secret),
      this.options.now(),
    );
    if (!saved) throw authErrors.twoFactorAlreadyEnabled();
    this.logger.log(`two-factor setup started: user ${auth.userId}`);
    return { secret: base32Encode(secret), otpauth_url: otpauthUrl(profile.email, secret) };
  }

  async verify(auth: AuthContext, body: unknown): Promise<RecoveryCodesBody> {
    const input = parseBody(totpCodeSchema, body);
    const key = this.requireKey();
    const state = await this.loadState(auth);
    if (state.enabled) throw authErrors.twoFactorAlreadyEnabled();
    if (state.secretEnc === null) throw authErrors.twoFactorSetupRequired();
    const secret = openSecret(key, auth.userId, state.secretEnc);
    if (secret === null) throw authErrors.twoFactorSetupRequired();

    await this.reserveAttempt(auth.userId);
    if (verifyTotp(secret, input.code, this.options.now().getTime()) === null) {
      throw authErrors.invalidTotp(HttpStatus.BAD_REQUEST, "code");
    }
    const codes = generateRecoveryCodes();
    const enabled = await this.repository.enable(
      auth.userId,
      state.secretEnc,
      codes.map(hashRecoveryCode),
      this.options.now(),
    );
    if (!enabled) throw authErrors.twoFactorSetupRequired();
    await this.store.clearAttempts(auth.userId);
    this.logger.log(`two-factor enabled: user ${auth.userId}`);
    return { recovery_codes: codes };
  }

  async disable(auth: AuthContext, body: unknown): Promise<void> {
    const input = parseBody(totpCodeSchema, body);
    const state = await this.loadState(auth);
    if (state.required) throw authErrors.twoFactorCannotDisable();
    if (!state.enabled) throw authErrors.twoFactorNotEnabled();

    if (!(await this.checkTotp(auth.userId, state, input.code))) {
      throw authErrors.invalidTotp(HttpStatus.BAD_REQUEST, "code");
    }
    if (!(await this.repository.disable(auth.userId, this.options.now()))) throw authErrors.twoFactorNotEnabled();
    this.logger.log(`two-factor disabled: user ${auth.userId}`);
  }

  // Used by login: the caller has already reserved the attempt, so this only answers whether the factor is valid.
  async verifyLoginFactor(userId: string, factor: LoginFactor): Promise<"valid" | "invalid_totp" | "invalid_recovery"> {
    const state = await this.repository.getState(userId);
    if (state?.enabled !== true) return "invalid_totp";
    if (factor.totpCode !== undefined) {
      return (await this.checkTotp(userId, state, factor.totpCode)) ? "valid" : "invalid_totp";
    }
    if (factor.recoveryCode === undefined) return "invalid_recovery";
    await this.reserveAttempt(userId);
    const consumed = await this.repository.consumeRecoveryCode(userId, hashRecoveryCode(factor.recoveryCode));
    if (!consumed) return "invalid_recovery";
    await this.store.clearAttempts(userId);
    this.logger.log(`recovery code used: user ${userId}`);
    return "valid";
  }

  async verifyEnabledTotp(userId: string, code: string): Promise<boolean> {
    const state = await this.repository.getState(userId);
    if (state?.enabled !== true) return false;
    return this.checkTotp(userId, state, code);
  }

  private async checkTotp(userId: string, state: TwoFactorState, code: string): Promise<boolean> {
    if (state.secretEnc === null) return false;
    const secret = openSecret(this.requireKey(), userId, state.secretEnc);
    if (secret === null) return false;
    await this.reserveAttempt(userId);
    const step = verifyTotp(secret, code, this.options.now().getTime());
    if (step === null || !(await this.store.claimStep(userId, step))) return false;
    await this.store.clearAttempts(userId);
    return true;
  }

  private async reserveAttempt(userId: string): Promise<void> {
    const reservation = await this.store.reserveAttempt(userId, this.options.now());
    if (!reservation.allowed) {
      this.logger.warn(`second factor attempts refused: user ${userId}`);
      throw authErrors.locked(reservation.retryAt);
    }
  }

  private async loadState(auth: AuthContext): Promise<TwoFactorState> {
    const state = await this.repository.getState(auth.userId);
    if (!state) throw await this.dropSession(auth);
    return state;
  }

  private async dropSession(auth: AuthContext): Promise<Error> {
    await this.sessions.destroy(auth.sessionId);
    return authErrors.unauthenticated();
  }

  private requireKey(): Buffer {
    if (this.twoFactor.encryptionKey === null) {
      this.logger.error("TWO_FACTOR_ENCRYPTION_KEY is not configured");
      throw authErrors.twoFactorUnavailable();
    }
    return this.twoFactor.encryptionKey;
  }
}
