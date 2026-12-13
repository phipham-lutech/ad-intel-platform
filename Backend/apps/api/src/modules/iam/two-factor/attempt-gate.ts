import { Inject, Injectable, Logger } from "@nestjs/common";

import { AUTH_OPTIONS } from "../auth/auth.config";
import { authErrors } from "../auth/auth.errors";
import { USER_REPOSITORY } from "../auth/users/user-repository";

import type { AuthOptions } from "../auth/auth.config";
import type { UserRepository } from "../auth/users/user-repository";

// Second-factor and re-authentication checks share the password lockout, so guessing codes with a stolen
// session is bounded exactly like guessing passwords.
@Injectable()
export class AttemptGate {
  private readonly logger = new Logger(AttemptGate.name);

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
  ) {}

  async reserve(userId: string): Promise<void> {
    const state = await this.users.beginPasswordAttempt(userId, this.options.now());
    if (state.locked) {
      this.logger.warn(`attempt refused while locked: user ${userId}`);
      throw authErrors.locked(state.lockedUntil);
    }
  }

  async reject(userId: string, fallback: Error): Promise<Error> {
    const now = this.options.now();
    const outcome = await this.users.recordFailedLogin(userId, now);
    if (outcome.lockedUntil !== null && outcome.lockedUntil > now) {
      this.logger.warn(`account locked after ${String(outcome.failedCount)} failed attempts: user ${userId}`);
      return authErrors.locked(outcome.lockedUntil);
    }
    return fallback;
  }

  async clear(userId: string): Promise<void> {
    const state = await this.users.recordCorrectPassword(userId, this.options.now(), false);
    if (state.locked) throw authErrors.locked(state.lockedUntil);
  }
}
