import { z } from 'zod';
import { PLAYER_STATUSES, type PlayerStatus } from './live.js';
import {
  ARROW_STYLES,
  createMapObjectSchema,
  FILL_PATTERNS,
  LINE_PATTERNS,
  MAP_OBJECT_KINDS,
  MARKER_AFFILIATIONS,
  type CreateMapObject,
  type MapGeometry,
  type MapObjectKind,
} from './map-objects.js';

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

/** Objet de carte transmis par radio : ce qu'il faut pour le recréer à l'identique (pas de photo, pas de commentaire). */
export interface MeshObject {
  id: string;
  kind: Exclude<MapObjectKind, 'photo'>;
  geometry: MapGeometry;
  label: string;
  style: {
    iconKey: string | null;
    affiliation: (typeof MARKER_AFFILIATIONS)[number];
    color: string;
    width: number;
    dashed: boolean;
    pattern: (typeof LINE_PATTERNS)[number];
    fill: boolean;
    fillPattern: (typeof FILL_PATTERNS)[number];
    arrowStyle: (typeof ARROW_STYLES)[number];
    fillOpacity: number;
    radius: number | null;
    showTime: boolean;
  };
}

export type MeshMessage =
  | { kind: 'position'; membershipId: string; lon: number; lat: number; accuracy: number | null; at: number }
  | { kind: 'status'; membershipId: string; status: PlayerStatus; at: number }
  /** Message du canal d'équipe (les seuls que la clé d'équipe peut porter sans fuite). */
  | { kind: 'message'; membershipId: string; id: string; body: string; position: { lon: number; lat: number } | null; at: number }
  /** Marqueur ou dessin partagé à l'équipe. */
  | { kind: 'object'; membershipId: string; object: MeshObject; at: number };

const KIND = { position: 1, status: 2, message: 3, object: 4 } as const;

/**
 * Taille utile d'un paquet Meshtastic (233 octets) moins notre enveloppe
 * chiffrée (en-tête 2, vecteur 12, étiquette 16) : au-delà, le message ne part
 * pas par radio (il attend le réseau, comme avant).
 */
export const MESH_MAX_PLAIN = 233 - 30;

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

class Out {
  private parts: number[] = [];
  byte(v: number) {
    this.parts.push(v & 0xff);
  }
  u16(v: number) {
    this.parts.push((v >>> 8) & 0xff, v & 0xff);
  }
  u32(v: number) {
    this.parts.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }
  i32(v: number) {
    this.u32(v >>> 0);
  }
  bytes(b: Uint8Array) {
    for (const x of b) this.parts.push(x);
  }
  /** Texte court précédé de sa longueur (255 octets au plus). */
  str(s: string) {
    const b = new TextEncoder().encode(s);
    if (b.length > 255) throw new Error('texte trop long');
    this.byte(b.length);
    this.bytes(b);
  }
  coord(lon: number, lat: number) {
    this.i32(Math.round(lon * 1e6));
    this.i32(Math.round(lat * 1e6));
  }
  done() {
    return Uint8Array.from(this.parts);
  }
}

class In {
  private o = 0;
  private view: DataView;
  constructor(private buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  private need(n: number) {
    if (this.o + n > this.buf.length) throw new Error('trame tronquée');
  }
  byte() {
    this.need(1);
    return this.buf[this.o++]!;
  }
  u16() {
    this.need(2);
    const v = this.view.getUint16(this.o);
    this.o += 2;
    return v;
  }
  u32() {
    this.need(4);
    const v = this.view.getUint32(this.o);
    this.o += 4;
    return v;
  }
  i32() {
    this.need(4);
    const v = this.view.getInt32(this.o);
    this.o += 4;
    return v;
  }
  bytes(n: number) {
    this.need(n);
    const b = this.buf.subarray(this.o, this.o + n);
    this.o += n;
    return b;
  }
  str() {
    return new TextDecoder().decode(this.bytes(this.byte()));
  }
  coord(): [number, number] {
    return [this.i32() / 1e6, this.i32() / 1e6];
  }
  rest() {
    return new TextDecoder().decode(this.bytes(this.buf.length - this.o));
  }
  get end() {
    return this.o === this.buf.length;
  }
}

/** Message → octets en clair (33 octets pour une position). Les horaires sont à la seconde. */
export function encodeMeshMessage(m: MeshMessage): Uint8Array {
  const out = new Out();
  out.byte((MESH_VERSION << 4) | KIND[m.kind]);
  out.bytes(uuidBytes(m.membershipId));
  switch (m.kind) {
    case 'position':
      out.coord(m.lon, m.lat);
      out.u16(m.accuracy === null ? 0xffff : Math.min(0xfffe, Math.max(0, Math.round(m.accuracy))));
      out.u32(Math.floor(m.at / 1000));
      break;
    case 'status':
      out.byte(PLAYER_STATUSES.indexOf(m.status));
      out.u32(Math.floor(m.at / 1000));
      break;
    case 'message':
      out.bytes(uuidBytes(m.id));
      out.u32(Math.floor(m.at / 1000));
      out.byte(m.position ? 1 : 0);
      if (m.position) out.coord(m.position.lon, m.position.lat);
      out.bytes(new TextEncoder().encode(m.body));
      break;
    case 'object': {
      const o = m.object;
      const st = o.style;
      out.bytes(uuidBytes(o.id));
      out.u32(Math.floor(m.at / 1000));
      out.byte(MAP_OBJECT_KINDS.indexOf(o.kind));
      out.byte(
        MARKER_AFFILIATIONS.indexOf(st.affiliation) |
          (LINE_PATTERNS.indexOf(st.pattern) << 2) |
          (FILL_PATTERNS.indexOf(st.fillPattern) << 4) |
          (ARROW_STYLES.indexOf(st.arrowStyle) << 6),
      );
      out.byte((st.dashed ? 1 : 0) | (st.fill ? 2 : 0) | (st.showTime ? 4 : 0));
      const rgb = parseInt(st.color.slice(1), 16);
      out.byte(rgb >> 16);
      out.byte(rgb >> 8);
      out.byte(rgb);
      out.byte(Math.round(st.width * 10));
      out.byte(Math.round(st.fillOpacity * 100));
      out.u32(st.radius === null ? 0 : Math.round(st.radius * 10));
      out.str(st.iconKey ?? '');
      out.str(o.label);
      const pts = o.geometry.type === 'Point' ? [o.geometry.coordinates] : o.geometry.type === 'LineString' ? o.geometry.coordinates : o.geometry.coordinates[0]!;
      out.u16(pts.length);
      for (const [lon, lat] of pts) out.coord(lon, lat);
      break;
    }
  }
  return out.done();
}

/** Octets en clair → message, ou null s'ils ne sont pas lisibles. */
export function decodeMeshMessage(buf: Uint8Array): MeshMessage | null {
  try {
    const r = new In(buf);
    const head = r.byte();
    if (head >> 4 !== MESH_VERSION) return null;
    const membershipId = bytesUuid(r.bytes(16));
    switch (head & 0x0f) {
      case KIND.position: {
        const [lon, lat] = r.coord();
        const acc = r.u16();
        const at = r.u32() * 1000;
        if (!r.end || Math.abs(lon) > 180 || Math.abs(lat) > 90) return null;
        return { kind: 'position', membershipId, lon, lat, accuracy: acc === 0xffff ? null : acc, at };
      }
      case KIND.status: {
        const status = PLAYER_STATUSES[r.byte()];
        const at = r.u32() * 1000;
        if (!status || !r.end) return null;
        return { kind: 'status', membershipId, status, at };
      }
      case KIND.message: {
        const id = bytesUuid(r.bytes(16));
        const at = r.u32() * 1000;
        const hasPos = r.byte() === 1;
        const pos = hasPos ? r.coord() : null;
        const body = r.rest();
        if (!body) return null;
        return { kind: 'message', membershipId, id, body, position: pos ? { lon: pos[0], lat: pos[1] } : null, at };
      }
      case KIND.object: {
        const id = bytesUuid(r.bytes(16));
        const at = r.u32() * 1000;
        const kind = MAP_OBJECT_KINDS[r.byte()];
        const packed = r.byte();
        const flags = r.byte();
        const color = `#${[r.byte(), r.byte(), r.byte()].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
        const width = r.byte() / 10;
        const fillOpacity = r.byte() / 100;
        const radius = r.u32();
        const iconKey = r.str();
        const label = r.str();
        const n = r.u16();
        const pts: [number, number][] = [];
        for (let i = 0; i < n; i++) pts.push(r.coord());
        if (!kind || kind === 'photo' || !r.end || n === 0) return null;
        const geometry: MapGeometry =
          kind === 'marker' || kind === 'circle'
            ? { type: 'Point', coordinates: pts[0]! }
            : kind === 'line' || kind === 'arrow'
              ? { type: 'LineString', coordinates: pts }
              : { type: 'Polygon', coordinates: [pts] };
        return {
          kind: 'object',
          membershipId,
          at,
          object: {
            id,
            kind,
            geometry,
            label,
            style: {
              iconKey: iconKey || null,
              affiliation: MARKER_AFFILIATIONS[packed & 3]!,
              pattern: LINE_PATTERNS[(packed >> 2) & 3] ?? 'none',
              fillPattern: FILL_PATTERNS[(packed >> 4) & 3] ?? 'solid',
              arrowStyle: ARROW_STYLES[(packed >> 6) & 1]!,
              dashed: (flags & 1) !== 0,
              fill: (flags & 2) !== 0,
              showTime: (flags & 4) !== 0,
              color,
              width,
              fillOpacity,
              radius: radius === 0 ? null : radius / 10,
            },
          },
        };
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * Message du canal d'équipe transmissible par radio ? Il doit tenir dans un
 * paquet (sinon il attend le réseau). Pur.
 */
export function meshMessageFits(m: MeshMessage): boolean {
  try {
    return encodeMeshMessage(m).length <= MESH_MAX_PLAIN;
  } catch {
    return false;
  }
}

/**
 * Objet créé sur la carte → version radio, seulement s'il est partagé à toute
 * l'équipe et se transmet sans rien perdre d'important (ni photo ni
 * commentaire) ; sinon null et il attend le réseau. Pur.
 */
export function meshObjectOf(o: CreateMapObject & { id: string }): MeshObject | null {
  const parsed = createMapObjectSchema.safeParse(o);
  if (!parsed.success) return null;
  const v = parsed.data;
  if (v.shareScope !== 'team' || v.kind === 'photo' || v.comment || v.style.photoId) return null;
  const s = v.style;
  return {
    id: o.id,
    kind: v.kind,
    geometry: v.geometry,
    label: v.label,
    style: {
      iconKey: s.iconKey,
      affiliation: s.affiliation,
      color: s.color.toUpperCase(),
      width: Math.round(s.width * 10) / 10,
      dashed: s.dashed,
      pattern: s.pattern,
      fill: s.fill,
      fillPattern: s.fillPattern,
      arrowStyle: s.arrowStyle,
      fillOpacity: Math.round(s.fillOpacity * 100) / 100,
      radius: s.radius === null ? null : Math.round(s.radius * 10) / 10,
      showTime: s.showTime,
    },
  };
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
  z.object({
    kind: z.literal('message'),
    membershipId: z.uuid(),
    id: z.uuid(),
    body: z.string().trim().min(1).max(500),
    position: z.object({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) }).nullable(),
    at: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('object'),
    membershipId: z.uuid(),
    /** Création d'objet partagé à l'équipe, telle que l'auteur l'a faite (id compris). */
    object: z.object({ id: z.uuid() }).passthrough(),
    at: z.number().int().positive(),
  }),
]);
export type MeshRelay = z.infer<typeof meshRelaySchema>;

/** Clé du maillage de l'équipe (16 octets en base64), donnée à ses seuls membres. */
export const meshKeySchema = z.object({ teamId: z.uuid(), key: z.string() });
export type MeshKey = z.infer<typeof meshKeySchema>;
