import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Jeton d'invitation (§3.6) : opaque, signé côté serveur, sans rien en clair.
 *   <identifiant aléatoire 128 bits>.<HMAC-SHA256 tronqué à 128 bits>
 * La signature permet de rejeter un jeton forgé sans toucher la base.
 */
const ID_BYTES = 16;
const MAC_BYTES = 16;

const mac = (secret: string, id: string) => createHmac('sha256', secret).update(id).digest().subarray(0, MAC_BYTES);

export function newInviteToken(secret: string): string {
  const id = randomBytes(ID_BYTES).toString('base64url');
  return `${id}.${mac(secret, id).toString('base64url')}`;
}

export function verifyInviteSignature(secret: string, token: string): boolean {
  const [id, sig, extra] = token.split('.');
  if (!id || !sig || extra !== undefined) return false;
  const given = Buffer.from(sig, 'base64url');
  const expected = mac(secret, id);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const hashInviteToken = (token: string) => createHash('sha256').update(token).digest('hex');

const key = (secret: string) => createHash('sha256').update(`bse-invite-enc:${secret}`).digest();

export function encryptToken(secret: string, token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function decryptToken(secret: string, payload: string): string {
  const raw = Buffer.from(payload, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key(secret), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
