import { z } from 'zod';

/**
 * Les erreurs de l'API portent un code stable (traduit par le client) et un
 * message français lisible tel quel.
 */
export const ERROR_CODES = [
  'VALIDATION',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'EMAIL_TAKEN',
  'BAD_CREDENTIALS',
  'MAIL_OFF',
  'RESET_INVALID',
  'RATE_LIMITED',
  'CONFLICT',
  'GAME_ARCHIVED',
  'GAME_RUNNING',
  'BAD_TRANSITION',
  'GAME_NOT_JOINABLE',
  'INVITE_INVALID',
  'INVITE_EXPIRED',
  'INVITE_REVOKED',
  'INVITE_EXHAUSTED',
  'INVITE_FORBIDDEN',
  'GAME_NOT_RUNNING',
  'FLAG_CODE',
  'FLAG_OWN',
  'FLAG_LOCKED',
  'FLAG_PREREQUISITES',
  'FLAG_NOT_OWNED',
  'FLAG_LEVEL',
  'FLAG_TOO_FAR',
  'FLAG_BUSY',
  'MESH_STALE',
  'MODE_DISABLED',
  'PERK_LEVEL',
  'PERK_QUOTA',
  'PERK_COOLDOWN',
  'PERK_POINTS',
  'JAMMED',
  'API_SCOPE',
  'NO_POSITION',
  'NO_TEAMMATE',
  'UPSTREAM',
  'INTERNAL',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const apiErrorSchema = z.object({
  error: z.object({ code: z.enum(ERROR_CODES), message: z.string() }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
