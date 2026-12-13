import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";

import { stepUpSchema } from "./step-up.schemas";
import { STEP_UP_STORE, STEP_UP_TTL_SECONDS } from "./step-up.store";
import { AUTH_OPTIONS } from "../auth/auth.config";
import { authErrors } from "../auth/auth.errors";
import { parseBody } from "../auth/auth.schemas";
import { verifyPassword } from "../auth/password";
import { SESSION_STORE } from "../auth/session/session-store";
import { USER_REPOSITORY } from "../auth/users/user-repository";
import { AttemptGate } from "../two-factor/attempt-gate";
import { TwoFactorService } from "../two-factor/two-factor.service";

import type { StepUpStore } from "./step-up.store";
import type { AuthOptions } from "../auth/auth.config";
import type { AuthContext } from "../auth/http";
import type { SessionStore } from "../auth/session/session-store";
import type { UserRepository } from "../auth/users/user-repository";

export interface StepUpGrantBody {
  expires_at: string;
}

@Injectable()
export class StepUpService {
  private readonly logger = new Logger(StepUpService.name);

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(SESSION_STORE) private readonly sessions: SessionStore,
    @Inject(STEP_UP_STORE) private readonly store: StepUpStore,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
    private readonly gate: AttemptGate,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async stepUp(auth: AuthContext, body: unknown): Promise<StepUpGrantBody> {
    const input = parseBody(stepUpSchema, body);
    const credentials = await this.users.findCredentialsById(auth.userId);
    if (credentials?.status !== "active") {
      await this.sessions.destroy(auth.sessionId);
      throw authErrors.unauthenticated();
    }
    if (input.totp_code !== undefined && !credentials.totpEnabled) throw authErrors.twoFactorNotEnabled();

    if (input.totp_code === undefined) {
      await this.gate.reserve(auth.userId);
      const ok = await verifyPassword(input.password ?? "", credentials.passwordHash);
      if (!ok) throw await this.gate.reject(auth.userId, authErrors.invalidStepUpPassword());
      await this.gate.clear(auth.userId);
    } else if (!(await this.twoFactor.verifyEnabledTotp(auth.userId, input.totp_code))) {
      throw authErrors.invalidTotp(HttpStatus.BAD_REQUEST, "totp_code");
    }

    const expiresAt = new Date(this.options.now().getTime() + STEP_UP_TTL_SECONDS * 1000);
    await this.store.grant(auth.sessionId, expiresAt);
    this.logger.log(`step-up granted: user ${auth.userId}`);
    return { expires_at: expiresAt.toISOString() };
  }

  async activeUntil(sessionId: string): Promise<Date | null> {
    const expiresAt = await this.store.get(sessionId);
    return expiresAt !== null && expiresAt > this.options.now() ? expiresAt : null;
  }

  async assertActive(sessionId: string): Promise<void> {
    if ((await this.activeUntil(sessionId)) === null) throw authErrors.stepUpRequired();
  }
}
