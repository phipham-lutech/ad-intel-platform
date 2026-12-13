import { z } from "zod";

const MAX_PASSWORD_LENGTH = 1024;

export const stepUpSchema = z
  .object({
    password: z.string().min(1).max(MAX_PASSWORD_LENGTH).optional(),
    totp_code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .refine((value) => (value.password === undefined) !== (value.totp_code === undefined), {
    error: "exactly one of password or totp_code",
  });
