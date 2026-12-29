import { Inject, Injectable } from "@nestjs/common";

import { assertDelegable, assertKeeps, assertMayTouch, assertScopeDelegable, effectiveOf } from "./access-rules";
import { toOverridesBody, toUserBody } from "./admin.bodies";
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
import { SESSION_STORE } from "../auth/session/session-store";
import { AccessService } from "../rbac/access.service";

import type { UserAppScopeBody, UserBody, UserOverridesBody } from "./admin.bodies";
import type { AdminRepository, UserPatch, UserRecord } from "./admin.types";
import type { CursorPage } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AuthOptions } from "../auth/auth.config";
import type { SessionStore } from "../auth/session/session-store";
import type { AccessContext } from "../rbac/access-context";

function auditShape(user: UserRecord): Record<string, unknown> {
  return {
    email: user.email,
    display_name: user.displayName,
    status: user.status,
    role_id: user.roleId,
    is_super_admin: user.superAdmin,
  };
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(ADMIN_REPOSITORY) private readonly repository: AdminRepository,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
    @Inject(SESSION_STORE) private readonly sessions: SessionStore,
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

  async create(rawBody: unknown, actor: AccessContext, audit: AuditRecorder): Promise<UserBody> {
    const body = parseWith(userCreateSchema, rawBody, "body");
    const role = await this.repository.findRole(body.role_ids);
    if (role === null) throw authErrors.validation("role_ids");
    assertDelegable(actor, [], effectiveOf(role.permissions, body.overrides));

    const passwordHash = await hashPassword(body.initial_password, this.options.scryptParams);
    const created = await this.repository.createUser(
      {
        email: body.email,
        displayName: body.display_name,
        passwordHash,
        roleId: role.id,
        overrides: body.overrides,
      },
      actor.userId,
    );
    if (created === "conflict") throw adminErrors.emailTaken();
    audit({
      permission: "users.create",
      entityId: created.id,
      before: null,
      after: { ...auditShape(created), ...body.overrides },
    });
    return toUserBody(created, this.options.now());
  }

  async update(rawId: string, rawBody: unknown, actor: AccessContext, audit: AuditRecorder): Promise<UserBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body = parseWith(userUpdateSchema, rawBody, "body");
    const target = await this.requireUser(id);
    assertMayTouch(actor, target);
    const patch: UserPatch = {};
    if (body.display_name !== undefined) patch.displayName = body.display_name;
    if (body.status !== undefined) patch.status = body.status;

    if (body.is_super_admin !== undefined && body.is_super_admin !== target.superAdmin) {
      if (!actor.isSuperAdmin) throw adminErrors.superAdminRequired();
      patch.superAdmin = body.is_super_admin;
    }
    if (body.role_ids !== undefined && body.role_ids !== target.roleId) {
      patch.roleId = await this.changedRole(target, body.role_ids, actor);
    }
    // A Super Admin reaches the second case only by dropping their own flag.
    if (id === actor.userId && (body.status === "disabled" || patch.superAdmin === false)) {
      throw adminErrors.selfLockout("users.update");
    }

    const updated = await this.repository.updateUser(id, patch);
    if (updated === null) throw adminErrors.userNotFound();
    if (updated === "last_super_admin") throw adminErrors.lastSuperAdmin();
    await this.access.invalidateUser(id);
    audit({ permission: "users.update", entityId: id, before: auditShape(target), after: auditShape(updated) });
    return toUserBody(updated, this.options.now());
  }

  async remove(rawId: string, actor: AccessContext, audit: AuditRecorder): Promise<void> {
    const id = parseWith(idParamSchema, rawId, "id");
    const target = await this.requireUser(id);
    assertMayTouch(actor, target);
    if (id === actor.userId) throw adminErrors.selfLockout("users.delete");
    const overrides = await this.repository.loadOverrides(id);

    const outcome = await this.repository.deleteUser(id, actor.userId);
    if (outcome === null) throw adminErrors.userNotFound();
    if (outcome === "last_super_admin") throw adminErrors.lastSuperAdmin();
    await this.access.invalidateUser(id);
    await this.sessions.destroyAllForUser(id);
    audit({
      permission: "users.delete",
      entityId: id,
      before: { ...auditShape(target), ...overrides, all_apps: target.allApps, app_ids: target.appIds },
      after: null,
    });
  }

  async overrides(rawId: string): Promise<UserOverridesBody> {
    const user = await this.requireUser(parseWith(idParamSchema, rawId, "id"));
    return toOverridesBody(user, await this.repository.loadOverrides(user.id));
  }

  async updateOverrides(
    rawId: string,
    rawBody: unknown,
    actor: AccessContext,
    audit: AuditRecorder,
  ): Promise<UserOverridesBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body = parseWith(overridesSchema, rawBody, "body");
    const user = await this.requireUser(id);
    assertMayTouch(actor, user);
    const before = await this.repository.loadOverrides(id);
    const after = effectiveOf(user.rolePermissions, body);
    assertDelegable(actor, effectiveOf(user.rolePermissions, before), after);
    if (id === actor.userId) assertKeeps(actor, "users.update", after);

    await this.repository.replaceOverrides(id, body, actor.userId);
    await this.access.invalidateUser(id);
    audit({ permission: "users.update", entityId: id, before, after: { grant: body.grant, revoke: body.revoke } });
    return toOverridesBody(user, body);
  }

  async updateAppScope(
    rawId: string,
    rawBody: unknown,
    actor: AccessContext,
    audit: AuditRecorder,
  ): Promise<UserAppScopeBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const body = parseWith(appScopeSchema, rawBody, "body");
    const user = await this.requireUser(id);
    assertMayTouch(actor, user);
    const appIds = body.all ? [] : body.app_ids;
    if ((await this.repository.unknownApps(appIds)).length > 0) throw authErrors.validation("app_ids");
    assertScopeDelegable(actor, user, { all: body.all, appIds });

    await this.repository.replaceAppScope(id, body.all, appIds);
    await this.access.invalidateUser(id);
    audit({
      permission: "users.update",
      entityId: id,
      before: { all: user.allApps, app_ids: user.appIds },
      after: { all: body.all, app_ids: appIds },
    });
    return { user_id: id, all: body.all, app_ids: appIds };
  }

  // Permission Overrides stay as they are: the new Role only replaces the defaults underneath them.
  private async changedRole(target: UserRecord, roleId: string, actor: AccessContext): Promise<string> {
    const role = await this.repository.findRole(roleId);
    if (role === null) throw authErrors.validation("role_ids");
    const overrides = await this.repository.loadOverrides(target.id);
    const after = effectiveOf(role.permissions, overrides);
    assertDelegable(actor, effectiveOf(target.rolePermissions, overrides), after);
    if (target.id === actor.userId) assertKeeps(actor, "users.update", after);
    return role.id;
  }

  private async requireUser(id: string): Promise<UserRecord> {
    const user = await this.repository.findUser(id);
    if (user === null) throw adminErrors.userNotFound();
    return user;
  }
}
