import { z } from 'zod';

/*
 * Drones reliés à une équipe (D65). La position vient de la radiocommande
 * (DJI Pilot 2, par MQTT) ; la vidéo est poussée en RTMP par l'appli du drone
 * (DJI Fly, DJI Pilot 2, FreeFlight 8…) puis relue par l'équipe.
 */

export const DRONE_BRANDS = ['dji', 'parrot', 'other'] as const;
export type DroneBrand = (typeof DRONE_BRANDS)[number];

export const createDroneSchema = z.object({
  name: z.string().trim().min(1).max(40),
  brand: z.enum(DRONE_BRANDS),
});
export type CreateDrone = z.infer<typeof createDroneSchema>;

export const dronePositionSchema = z.object({
  lon: z.number(),
  lat: z.number(),
  /** Hauteur au-dessus du décollage, en mètres. */
  altitude: z.number().nullable(),
  /** Cap de l'appareil, degrés depuis le nord. */
  heading: z.number().nullable(),
  seenAt: z.string(),
});
export type DronePosition = z.infer<typeof dronePositionSchema>;

/** Ce que voit l'équipe : jamais les secrets de diffusion ni d'appairage. */
export const droneSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  teamId: z.uuid().nullable(),
  name: z.string(),
  brand: z.enum(DRONE_BRANDS),
  ownerMembershipId: z.uuid().nullable(),
  ownerName: z.string(),
  position: dronePositionSchema.nullable(),
  /** Une vidéo arrive en ce moment. */
  videoLive: z.boolean(),
  /** La radiocommande est appairée (DJI Pilot 2). */
  linked: z.boolean(),
  createdAt: z.string(),
});
export type Drone = z.infer<typeof droneSchema>;

/** Réglages réservés au pilote (celui qui a ajouté le drone) et à l'orga. */
export const droneSetupSchema = z.object({
  drone: droneSchema,
  /** Lien RTMP complet à coller dans l'appli du drone. */
  rtmpUrl: z.string().nullable(),
  /** Le même, en deux parties (certaines applis demandent serveur + clé). */
  rtmpServer: z.string().nullable(),
  streamKey: z.string(),
  /** DJI Pilot 2 est utilisable : le serveur a une licence DJI. */
  djiPilotReady: z.boolean(),
});
export type DroneSetup = z.infer<typeof droneSetupSchema>;

export const pairCodeSchema = z.object({ code: z.string(), expiresAt: z.string() });

/** Appairage depuis la radiocommande : seulement le code à 6 chiffres. */
export const pairDroneSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Code à 6 chiffres.') });

export const pairResultSchema = z.object({
  droneId: z.uuid(),
  droneName: z.string(),
  mqtt: z.object({ host: z.string(), username: z.string(), password: z.string() }),
  dji: z.object({ appId: z.string(), appKey: z.string(), license: z.string() }).nullable(),
  platformName: z.string(),
  workspaceId: z.uuid(),
});
export type PairResult = z.infer<typeof pairResultSchema>;

/** Lecture de la vidéo : adresse HLS signée, valable quelques heures. */
export const droneVideoSchema = z.object({ hlsUrl: z.string(), expiresAt: z.string() });

/** Durée de validité d'un code d'appairage. */
export const PAIR_CODE_TTL_MS = 10 * 60_000;
/** Position plus vieille que ça : le drone est affiché comme perdu. */
export const DRONE_STALE_MS = 30_000;

/**
 * Position d'un aéronef dans un message OSD de DJI Cloud API (`thing/product/<sn>/osd`).
 * Les messages de la radiocommande (sans cap ni hauteur) sont ignorés. Pur.
 */
export function djiOsdPosition(payload: unknown): { lon: number; lat: number; altitude: number | null; heading: number | null } | null {
  const data = (payload as { data?: Record<string, unknown> } | null)?.data;
  if (!data || typeof data !== 'object') return null;
  const lat = data.latitude;
  const lon = data.longitude;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  // 0,0 : pas encore de fix GPS.
  if ((lat === 0 && lon === 0) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const isAircraft = 'attitude_head' in data || 'elevation' in data || 'height' in data;
  if (!isAircraft) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const head = num(data.attitude_head);
  return { lon, lat, altitude: num(data.elevation) ?? num(data.height), heading: head === null ? null : ((head % 360) + 360) % 360 };
}
