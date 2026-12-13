import { z } from "zod";

export const totpCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/) });
