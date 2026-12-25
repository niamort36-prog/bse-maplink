import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Lien « mot de passe oublié » (D141) : jeton signé, valable une heure. L'empreinte du mot de passe entre dans la
 * signature : dès qu'il change, tous les liens déjà envoyés sont morts. Rien à stocker.
 */
export const RESET_MINUTES = 60;

const sign = (secret: string, accountId: string, expires: string, passwordHash: string) =>
  createHmac('sha256', secret).update(`reset:${accountId}:${expires}:${passwordHash}`).digest('base64url');

export function resetToken(secret: string, account: { id: string; passwordHash: string }, now = Date.now()): string {
  const expires = String(now + RESET_MINUTES * 60_000);
  return `${account.id}.${expires}.${sign(secret, account.id, expires, account.passwordHash)}`;
}

/** Compte visé par un jeton, à charger avant de le vérifier. */
export const resetAccountId = (token: string) => token.split('.')[0] ?? '';

export function verifyReset(secret: string, account: { id: string; passwordHash: string }, token: string, now = Date.now()): boolean {
  const [id, expires, signature, ...rest] = token.split('.');
  if (rest.length || id !== account.id || !expires || !signature || !(Number(expires) > now)) return false;
  const wanted = Buffer.from(sign(secret, account.id, expires, account.passwordHash));
  const given = Buffer.from(signature);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
