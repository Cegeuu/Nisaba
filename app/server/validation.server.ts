import { z } from "zod";

export const setupStartSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  displayName: z.string().trim().min(1).max(120),
  email: z.email().max(254),
  locale: z.enum(["nl", "en"]).default("nl"),
});

export const nicknameSchema = z.string().trim().min(1).max(60);
