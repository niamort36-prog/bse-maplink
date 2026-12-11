import { createHash, randomBytes } from 'node:crypto';

/** Jeton de session : 256 bits aléatoires, encodés en base64url. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Seul ce hachage est stocké : une fuite de la base ne donne aucune session. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
