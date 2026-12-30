import { z } from "zod";

export const bootstrapSchema = z.object({
  fullName: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(12),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
