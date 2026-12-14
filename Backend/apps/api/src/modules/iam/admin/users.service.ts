import { Inject, Injectable } from "@nestjs/common";

import { keepsUserManagement, toOverridesBody, toUserBody } from "./admin.bodies";
import { adminErrors } from "./admin.errors";
import {
  appScopeSchema,
  decodeUserCursor,
  encodeUserCursor,
  idParamSchema,
  overridesSchema,
  parseWith,
  userCreateSchema,
  userListQuerySchema,
  userUpdateSchema,
} from "./admin.schemas";
import { ADMIN_REPOSITORY } from "./admin.types";
import { AUTH_OPTIONS } from "../auth/auth.config";
import { authErrors } from "../auth/auth.errors";
import { hashPassword } from "../auth/password";
import { AccessService } from "../rbac/access.service";

import type { OverridesPayload, UserAppScopeBody, UserBody, UserOverridesBody } from "./admin.bodies";
import type { AdminRepository, UserPatch, UserRecord } from "./admin.types";
import type { CursorPage } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AuthOptions } from "../auth/auth.config";

const PERMISSION = "users.manage";

function auditShape(user: UserRecord): Record<string, unknown> {
  return { email: user.email, display_name: user.displayName, status: user.status, role_id: user.roleId };
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(ADMIN_REPOSITORY) private readonly repository: AdminRepository,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
    private readonly access: AccessService,
  ) {}

  async list(rawQuery: unknown): Promise<CursorPage<UserBody>> {
    const query = parseWith(userListQuerySchema, rawQuery ?? {}, "query");
    const rows = await this.repository.listUsers({
      limit: query.limit + 1,
      ...(query.q === undefined ? {} : { search: query.q }),
      ...(query.cursor === undefined ? {} : { afterEmail: decodeUserCursor(query.cursor) }),
    });
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    const now = this.options.now();
    return {
      items: page.map((user) => toUserBody(user, now)),
      next_cursor: rows.length > query.limit && last !== undefined ? encodeUserCursor(last.email) : null,
    };
  }

  async create(rawBody: unknown, audit: AuditRecorder): Promise<UserBody> {
    const body = parseWith(userCreateSchema, rawBody, "body");
    if ((await this.repository.findRole(body.role_ids)) === null) throw authErrors.validation("role_ids");
    const passwordHash = await hashPassword(body.initial_password, this.options.scryptParams);
    const created = await this.repository.createUser({
      email: body.email,
      displayName: body.display_name,
      passwordHash,
      roleId: body.role_ids,
    });
    if (created === "conflict") throw adminErrors.emailTaken();
    audit({ permission: PERMISSION, entityId: created.id, before: null, after: auditShape(created) });
    return toUserBody(created, this.options.now());
  }

  async update(rawId: string, rawBody: unknown, actorId: string, audit: AuditRecorder): Promise<UserBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body = parseWith(userUpdateSchema, rawBody, "body");
    const target = await this.requireUser(id);
    const patch: UserPatch = {};
    if (body.display_name !== undefined) patch.displayName = body.display_name;
    if (body.status !== undefined) patch.status = body.status;

    if (body.role_ids !== undefined) {
      const role = await this.repository.findRole(body.role_ids);
      if (role === null) throw authErrors.validation("role_ids");
      patch.roleId = role.id;
      if (id === actorId && role.id !== target.roleId) {
        const overrides = await this.repository.loadOverrides(id);
        if (!keepsUserManagement(role.permissions, overrides)) throw adminErrors.selfLockout();
      }
    }
    if (id === actorId && body.status === "disabled") throw adminErrors.selfLockout();

    const updated = await this.repository.updateUser(id, patch);
    if (updated === null) throw adminErrors.userNotFound();
    await this.access.invalidateUser(id);
    audit({ permission: PERMISSION, entityId: id, before: auditShape(target), after: auditShape(updated) });
    return toUserBody(updated, this.options.now());
  }

  async overrides(rawId: string): Promise<UserOverridesBody> {
    const user = await this.requireUser(parseWith(idParamSchema, rawId, "id"));
    return toOverridesBody(user.id, user.rolePermissions, await this.repository.loadOverrides(user.id));
  }

  async updateOverrides(
    rawId: string,
    rawBody: unknown,
    actorId: string,
    audit: AuditRecorder,
  ): Promise<UserOverridesBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body: OverridesPayload = parseWith(overridesSchema, rawBody, "body");
    const user = await this.requireUser(id);
    if (id === actorId && !keepsUserManagement(user.rolePermissions, body)) throw adminErrors.selfLockout();

    const before = await this.repository.loadOverrides(id);
    await this.repository.replaceOverrides(id, body, actorId);
    await this.access.invalidateUser(id);
    audit({ permission: PERMISSION, entityId: id, before, after: { grant: body.grant, revoke: body.revoke } });
    return toOverridesBody(id, user.rolePermissions, body);
  }

  async updateAppScope(rawId: string, rawBody: unknown, audit: AuditRecorder): Promise<UserAppScopeBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body = parseWith(appScopeSchema, rawBody, "body");
    const user = await this.requireUser(id);
    const appIds = body.all ? [] : body.app_ids;
    if ((await this.repository.unknownApps(appIds)).length > 0) throw authErrors.validation("app_ids");

    await this.repository.replaceAppScope(id, body.all, appIds);
    await this.access.invalidateUser(id);
    audit({
      permission: PERMISSION,
      entityId: id,
      before: { all: user.allApps, app_ids: user.appIds },
      after: { all: body.all, app_ids: appIds },
    });
    return { user_id: id, all: body.all, app_ids: appIds };
  }

  private async requireUser(id: string): Promise<UserRecord> {
    const user = await this.repository.findUser(id);
    if (user === null) throw adminErrors.userNotFound();
    return user;
  }
}
