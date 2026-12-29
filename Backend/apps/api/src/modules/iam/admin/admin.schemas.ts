import { isPermissionKey, PERMISSION_KEYS, ROLE_LEVELS } from "@adintel/shared";
import { z } from "zod";

import { authErrors } from "../auth/auth.errors";

import type { PermissionKey } from "@adintel/shared";

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 1024;
const MAX_NAME_LENGTH = 120;
const MAX_EMAIL_LENGTH = 254;
const MAX_CURSOR_LENGTH = 400;

const name = z.string().trim().min(1).max(MAX_NAME_LENGTH);
const id = z.uuid();
const permissionKey = z.string().refine(isPermissionKey);

// Catalog order, no duplicates: the same set always reads back the same way.
function normalizePermissions(keys: readonly string[]): PermissionKey[] {
  const wanted = new Set(keys);
  return PERMISSION_KEYS.filter((key) => wanted.has(key));
}

export const idParamSchema = id;

export const userListQuerySchema = z.object({
  q: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
  cursor: z.string().min(1).max(MAX_CURSOR_LENGTH).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

// A user has exactly one role in the database; contract v1 spells it role_ids.
const singleRole = z.tuple([id]).transform(([roleId]) => roleId);

export const overridesSchema = z
  .object({
    grant: z.array(permissionKey).max(PERMISSION_KEYS.length).transform(normalizePermissions),
    revoke: z.array(permissionKey).max(PERMISSION_KEYS.length).transform(normalizePermissions),
  })
  .refine((body) => !body.grant.some((key) => body.revoke.includes(key)), { path: ["revoke"] });

export const userCreateSchema = z.object({
  email: z.string().trim().toLowerCase().max(MAX_EMAIL_LENGTH).pipe(z.email()),
  display_name: name,
  role_ids: singleRole,
  initial_password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  overrides: overridesSchema.default({ grant: [], revoke: [] }),
});

export const userUpdateSchema = z
  .object({
    display_name: name.optional(),
    status: z.enum(["active", "disabled"]).optional(),
    role_ids: singleRole.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), { path: ["body"] });

export const roleInputSchema = z.object({
  name,
  level: z.enum(ROLE_LEVELS),
  require_2fa: z.boolean(),
  permissions: z.array(permissionKey).max(PERMISSION_KEYS.length).transform(normalizePermissions),
});

const idSet = z
  .array(id)
  .max(1000)
  .transform((ids) => [...new Set(ids.map((value) => value.toLowerCase()))].sort());

export const appScopeSchema = z.object({ all: z.boolean(), app_ids: idSet });

export const teamInputSchema = z.object({ name, leader_ids: idSet, member_ids: idSet });

export const securitySettingsSchema = z.object({
  require_2fa_all: z.boolean(),
  session_idle_minutes: z.number().int().min(5).max(43_200),
  lockout_attempts: z.number().int().min(1).max(100),
  lockout_minutes: z.number().int().min(1).max(1440),
});

export function parseWith<T extends z.ZodType>(schema: T, value: unknown, root: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const path = result.error.issues[0]?.path.map(String).join(".");
  throw authErrors.validation(path === undefined || path === "" ? root : path);
}

export function encodeUserCursor(email: string): string {
  return Buffer.from(email, "utf8").toString("base64url");
}

export function decodeUserCursor(cursor: string): string {
  const email = Buffer.from(cursor, "base64url").toString("utf8");
  if (email === "" || email !== email.toLowerCase()) throw authErrors.validation("cursor");
  return email;
}

// Role code for a new Role, derived from its name: lowercase ASCII words joined by underscores.
export function roleCodeFromName(roleName: string): string {
  const ascii = roleName
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (ascii === "") return "role";
  return /^[a-z]/.test(ascii) ? ascii : `role_${ascii}`;
}
