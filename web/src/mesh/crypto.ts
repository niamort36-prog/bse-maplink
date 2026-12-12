import { MESH_MAGIC } from '@bse/shared';

/**
 * Chiffrement des trames radio (D73) : AES-GCM avec la clé de l'équipe, lié à
 * l'équipe (données associées). Un adversaire sur le même maillage ne lit ni ne
 * fabrique de trame. Format : « BS » + vecteur (12 octets) + chiffré.
 */
const IV = 12;
/** WebCrypto veut un tampon à lui (pas une vue partagée) : copie. */
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer;

function b64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

export async function importMeshKey(base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', buf(b64(base64)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, teamId: string, plain: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(new TextEncoder().encode(teamId)) }, key, buf(plain)));
  const out = new Uint8Array(2 + IV + ct.length);
  out.set(MESH_MAGIC, 0);
  out.set(iv, 2);
  out.set(ct, 2 + IV);
  return out;
}

/** Trame d'une autre équipe, d'une autre application ou altérée : null. */
export async function open(key: CryptoKey, teamId: string, frame: Uint8Array): Promise<Uint8Array | null> {
  if (frame.length < 2 + IV + 16 || frame[0] !== MESH_MAGIC[0] || frame[1] !== MESH_MAGIC[1]) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buf(frame.subarray(2, 2 + IV)), additionalData: buf(new TextEncoder().encode(teamId)) },
      key,
      buf(frame.subarray(2 + IV)),
    );
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}
