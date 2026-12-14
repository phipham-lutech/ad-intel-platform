import { z } from "zod";

export const requestRecommendationSchema = z.object({ evaluation_id: z.uuid() });

export const decideRecommendationSchema = z.object({ status: z.enum(["accepted", "rejected"]) });

export const recommendationIdSchema = z.object({ id: z.uuid() });
