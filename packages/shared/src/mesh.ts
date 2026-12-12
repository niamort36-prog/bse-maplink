import { z } from 'zod';
import { PLAYER_STATUSES, type PlayerStatus } from './live.js';

/**
 * Relais Meshtastic (D73) : quand le réseau tombe, les joueurs équipés d'un
 * module LoRa Meshtastic s'échangent positions et statuts par la radio ; tout
 * joueur qui a encore du réseau reverse au serveur ce qu'il entend.
 *
 * Sur la radio, un message est chiffré (AES-GCM) avec la clé de l'équipe :
 * un adversaire sur le même maillage ne lit rien. Ce fichier ne fait que le
 * format binaire en clair, compact (les trames LoRa sont minuscules). Pur.
 */

/** Port Meshtastic des applications privées. */
export const MESH_PORT = 256;
/** En-tête de nos trames sur ce port (d'autres applications peuvent l'utiliser). */
export const MESH_MAGIC = [0x42, 0x53] as const; // « BS »
export const MESH_VERSION = 1;

export type MeshMessage =
  | { kind: 'position'; membershipId: string; lon: number; lat: number; accuracy: number | null; at: number }
  | { kind: 'status'; membershipId: string; status: PlayerStatus; at: number };

const KIND = { position: 1, status: 2 } as const;

function uuidBytes(id: string): Uint8Array {
  const hex = id.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error('identifiant invalide');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesUuid(b: Uint8Array): string {
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Message → octets en clair (33 octets pour une position). Les horaires sont à la seconde. */
export function encodeMeshMessage(m: MeshMessage): Uint8Array {
  const size = m.kind === 'position' ? 1 + 16 + 4 + 4 + 2 + 4 : 1 + 16 + 1 + 4;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  buf[0] = (MESH_VERSION << 4) | KIND[m.kind];
  buf.set(uuidBytes(m.membershipId), 1);
  let o = 17;
  if (m.kind === 'position') {
    view.setInt32(o, Math.round(m.lon * 1e6));
    view.setInt32(o + 4, Math.round(m.lat * 1e6));
    view.setUint16(o + 8, m.accuracy === null ? 0xffff : Math.min(0xfffe, Math.max(0, Math.round(m.accuracy))));
    o += 10;
  } else {
    buf[o] = PLAYER_STATUSES.indexOf(m.status);
    o += 1;
  }
  view.setUint32(o, Math.floor(m.at / 1000));
  return buf;
}

/** Octets en clair → message, ou null s'ils ne sont pas lisibles. */
export function decodeMeshMessage(buf: Uint8Array): MeshMessage | null {
  if (buf.length < 18 || buf[0]! >> 4 !== MESH_VERSION) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const membershipId = bytesUuid(buf.subarray(1, 17));
  const kind = buf[0]! & 0x0f;
  if (kind === KIND.position && buf.length === 31) {
    const lon = view.getInt32(17) / 1e6;
    const lat = view.getInt32(21) / 1e6;
    const acc = view.getUint16(25);
    if (Math.abs(lon) > 180 || Math.abs(lat) > 90) return null;
    return { kind: 'position', membershipId, lon, lat, accuracy: acc === 0xffff ? null : acc, at: view.getUint32(27) * 1000 };
  }
  if (kind === KIND.status && buf.length === 22) {
    const status = PLAYER_STATUSES[buf[17]!];
    if (!status) return null;
    return { kind: 'status', membershipId, status, at: view.getUint32(18) * 1000 };
  }
  return null;
}

/** Un relais n'accepte que des messages récents : au-delà, la donnée ne sert plus qu'au replay. */
export const MESH_RELAY_MAX_AGE_MS = 15 * 60_000;

/** Ce qu'un joueur relais envoie au serveur (Socket.IO `mesh:relay`). */
export const meshRelaySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('position'),
    membershipId: z.uuid(),
    lon: z.number().min(-180).max(180),
    lat: z.number().min(-90).max(90),
    accuracy: z.number().min(0).max(100_000).nullable(),
    at: z.number().int().positive(),
  }),
  z.object({ kind: z.literal('status'), membershipId: z.uuid(), status: z.enum(PLAYER_STATUSES), at: z.number().int().positive() }),
]);
export type MeshRelay = z.infer<typeof meshRelaySchema>;

/** Clé du maillage de l'équipe (16 octets en base64), donnée à ses seuls membres. */
export const meshKeySchema = z.object({ teamId: z.uuid(), key: z.string() });
export type MeshKey = z.infer<typeof meshKeySchema>;
