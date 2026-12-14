import { Inject, Injectable } from "@nestjs/common";

import { toSecurityBody } from "./admin.bodies";
import { parseWith, securitySettingsSchema } from "./admin.schemas";
import { ADMIN_REPOSITORY } from "./admin.types";

import type { SecuritySettingsBody } from "./admin.bodies";
import type { AdminRepository } from "./admin.types";
import type { AuditRecorder } from "../audit/audit.context";

const PERMISSION = "security.manage";

@Injectable()
export class SecuritySettingsService {
  constructor(@Inject(ADMIN_REPOSITORY) private readonly repository: AdminRepository) {}

  async read(): Promise<SecuritySettingsBody> {
    return toSecurityBody(await this.repository.readSecuritySettings());
  }

  async update(rawBody: unknown, actorId: string, audit: AuditRecorder): Promise<SecuritySettingsBody> {
    const body = parseWith(securitySettingsSchema, rawBody, "body");
    const before = await this.repository.readSecuritySettings();
    await this.repository.writeSecuritySettings(
      {
        require2faAll: body.require_2fa_all,
        sessionIdleMinutes: body.session_idle_minutes,
        lockoutAttempts: body.lockout_attempts,
        lockoutMinutes: body.lockout_minutes,
      },
      actorId,
    );
    audit({ permission: PERMISSION, entityId: "security", before: toSecurityBody(before), after: body });
    return body;
  }
}
