import { z } from 'zod';

export const registerSchema = z.object({
  email: z.email().max(254).transform((s) => s.toLowerCase()),
  password: z.string().min(10, 'Le mot de passe doit faire au moins 10 caractères.').max(200),
  displayName: z.string().trim().min(2).max(60),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.email().max(254).transform((s) => s.toLowerCase()),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Mot de passe oublié (D141) : demande d'un lien par e-mail, puis nouveau mot de passe avec le jeton du lien. */
export const forgotPasswordSchema = loginSchema.pick({ email: true });
export const resetPasswordSchema = registerSchema.pick({ password: true }).extend({ token: z.string().min(1).max(300) });

export const accountRoleSchema = z.enum(['superadmin', 'orga']);
export type AccountRole = z.infer<typeof accountRoleSchema>;

export const accountSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: accountRoleSchema,
});
export type Account = z.infer<typeof accountSchema>;

export const sessionResponseSchema = z.object({
  token: z.string(),
  account: accountSchema,
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
