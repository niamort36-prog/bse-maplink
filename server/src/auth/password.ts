import { hash, verify } from '@node-rs/argon2';

// Paramètres argon2id recommandés par l'OWASP (19 Mio, 2 passes).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string) => hash(password, OPTIONS);

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** Hachage factice : on vérifie quand même un mot de passe si l'e-mail est inconnu, pour ne pas révéler son existence par le temps de réponse. */
export const DUMMY_HASH = await hashPassword('mot-de-passe-factice-pour-egaliser-le-temps');
