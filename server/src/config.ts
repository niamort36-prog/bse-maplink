import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z.string().default('postgres://bse:bse@localhost:5433/bse'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  SUPERADMIN_EMAIL: z.string().default('').transform((s) => s.trim().toLowerCase()),
  INVITE_SECRET: z.string().min(32, 'INVITE_SECRET doit faire au moins 32 caractères.'),
  LOG_LEVEL: z.string().default('info'),
  /** Autoriser les webhooks vers des adresses internes et en HTTP (dev et tests seulement). */
  WEBHOOK_ALLOW_PRIVATE: z
    .string()
    .default('false')
    .transform((s) => s === 'true' || s === '1'),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuration invalide :\n${details}`);
  }
  return parsed.data;
}
