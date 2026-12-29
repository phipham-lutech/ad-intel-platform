import { z } from "zod";

import { authErrors } from "./auth.errors";
import { avatarIdSchema } from "./avatar";

const MAX_PASSWORD_LENGTH = 1024;
const MIN_NEW_PASSWORD_LENGTH = 12;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  totp_code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  recovery_code: z.string().min(1).max(64).optional(),
});

export const changePasswordSchema = z.object({
  current_password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  new_password: z.string().min(MIN_NEW_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
});

export const setAvatarSchema = z.object({ avatar: avatarIdSchema.nullable() });

export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const path = result.error.issues[0]?.path.map(String).join(".");
  throw authErrors.validation(path === undefined || path === "" ? "body" : path);
}
