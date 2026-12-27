import { z } from 'zod';
import { distanceMeters } from './geo.js';

/*
 * Connecteur BravoSierraMortar (D79). BSM simule des tirs de mortier longue
 * distance ; ses sessions vivent dans une base Firebase, par code de session,
 * avec deux mortiers (« blue », « red »). L'orga relie une session à sa partie
 * et associe chaque mortier à une équipe : le serveur lit la session, montre le
 * mortier à son équipe, la trajectoire des tirs à l'équipe qui tire, la zone
 * d'impact à tous, et prévient chaque joueur pris dans la zone.
 *
 * Obus spéciaux (D171) : le fumigène ne touche personne ; l'IEM et le toxique
 * laissent une zone active quelque temps, qui brouille ou élimine ceux qui y sont.
 */

export const BSM_TEAMS = ['blue', 'red'] as const;
export type BsmTeam = (typeof BSM_TEAMS)[number];

/** Obus spéciaux de BSM : leur zone reste active après l'impact. */
export const MORTAR_EFFECTS = ['emp', 'gas'] as const;
export type MortarEffect = (typeof MORTAR_EFFECTS)[number];
export const MORTAR_KINDS = ['he', 'smoke', ...MORTAR_EFFECTS] as const;
export type MortarKind = (typeof MORTAR_KINDS)[number];

/** Code de session BSM : sert de chemin dans la base Firebase, donc sans « . # $ [ ] / ». */
export const bsmSessionSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Code de session : lettres, chiffres, « - » ou « _ », 64 caractères au plus.');

export const mortarLinkSchema = z.object({
  enabled: z.boolean().default(false),
  session: z.union([bsmSessionSchema, z.literal('')]).default(''),
  /** Équipe de la partie associée à chaque mortier de BSM (null = mortier ignoré). */
  teams: z.object({ blue: z.uuid().nullable().default(null), red: z.uuid().nullable().default(null) }).default({ blue: null, red: null }),
  /** Le joueur touché passe aussi au statut « touché ». */
  hitSetsStatus: z.boolean().default(false),
  /** Obus IEM : ce qu'il coupe dans sa zone, alliés compris (comme le brouilleur, §5.2). */
  emp: z
    .object({ jamMap: z.boolean().default(true), disruptChat: z.boolean().default(true), jamPerks: z.boolean().default(true) })
    .default({ jamMap: true, disruptChat: true, jamPerks: true }),
});
export type MortarLink = z.infer<typeof mortarLinkSchema>;
export const DEFAULT_MORTAR_LINK: MortarLink = mortarLinkSchema.parse({});
export function mortarLinkOf(raw: unknown): MortarLink {
  const parsed = mortarLinkSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_MORTAR_LINK;
}

const lonLat = z.tuple([z.number(), z.number()]);

export const mortarShotSchema = z.object({
  id: z.uuid(),
  bsmTeam: z.enum(BSM_TEAMS),
  teamId: z.uuid().nullable(),
  /** Départ : équipe qui tire et orgas seulement (il trahirait le mortier). */
  start: lonLat.nullable(),
  end: lonLat,
  /** Rayon de la zone d'impact, en mètres. */
  radius: z.number(),
  kind: z.enum(MORTAR_KINDS),
  /** Nuage poussé par le vent : la zone va à `radius` de la ligne `end`–`tail`. */
  tail: lonLat.nullable(),
  /** Fin de la zone d'effet (obus spéciaux). */
  endsAt: z.string().nullable(),
  /** Nuage toxique : temps passé dedans avant élimination, en secondes. */
  delaySec: z.number().int().nullable(),
  /** Départ du tir (heure serveur de réception) : équipe qui tire et orgas, pour animer l'obus. */
  firedAt: z.string().nullable(),
  impactAt: z.string(),
  /** Tireur : équipe qui tire et orgas. */
  by: z.string().nullable(),
  /** Joueurs touchés (orgas), une fois l'impact passé. */
  hits: z.number().int().nullable(),
});
export type MortarShot = z.infer<typeof mortarShotSchema>;

export const mortarStateSchema = z.object({
  enabled: z.boolean(),
  mortars: z.array(z.object({ bsmTeam: z.enum(BSM_TEAMS), teamId: z.uuid().nullable(), position: lonLat, updatedAt: z.string() })),
  shots: z.array(mortarShotSchema),
  /** Orgas : dernier relevé réussi et dernière erreur de lecture de la session. */
  sync: z.object({ at: z.string().nullable(), error: z.string().nullable() }).nullable(),
});
export type MortarState = z.infer<typeof mortarStateSchema>;

/* ---------- Données de BSM (lues telles quelles dans sa base) ---------- */

const latLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export const bsmShotSchema = z.object({
  role: z.enum(BSM_TEAMS),
  start: latLng,
  end: latLng,
  tnt: z.number().positive().max(1000).optional(),
  /** Temps de vol, en secondes. */
  time: z.number().min(0).max(600).optional(),
  /** Heure du tir sur l'appareil qui a tiré (ms). */
  firedAt: z.number().optional(),
  by: z.string().max(80).optional(),
  /** Obus fumigène : un nuage, personne n'est touché. */
  smoke: z.boolean().optional(),
  /** Obus spécial, et sa zone réglée dans BSM : rayon (m), durée et délai (s), bout de la traînée. */
  fx: z.enum(MORTAR_EFFECTS).optional(),
  radius: z.number().positive().optional(),
  dur: z.number().positive().optional(),
  delay: z.number().min(0).optional(),
  tail: latLng.optional(),
});
export type BsmShot = z.infer<typeof bsmShotSchema>;

/** Rayon d'effet d'un obus : celui que BSM dessine (20 m par unité de charge). Pur. */
export const impactRadius = (tnt: number | undefined) => (tnt && tnt > 0 ? tnt : 1) * 20;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
/** La traînée d'un nuage ne va pas plus loin que ça du point d'impact, en mètres. */
const MAX_TAIL_M = 5_000;

/**
 * Zone d'un obus spécial, ou null pour les autres. La base de BSM est ouverte à
 * qui connaît le code de session : rayon, durée, délai et traînée sont bornés. Pur.
 */
export function shotZone(shot: Pick<BsmShot, 'fx' | 'radius' | 'dur' | 'delay' | 'tail' | 'end'>) {
  if (!shot.fx) return null;
  const emp = shot.fx === 'emp';
  const near = shot.tail && distanceMeters({ lon: shot.tail.lng, lat: shot.tail.lat }, { lon: shot.end.lng, lat: shot.end.lat }) <= MAX_TAIL_M;
  return {
    kind: shot.fx,
    radius: clamp(shot.radius ?? (emp ? 100 : 40), 5, 2000),
    durationSec: clamp(shot.dur ?? (emp ? 300 : 180), 10, 3600),
    delaySec: emp ? null : Math.round(clamp(shot.delay ?? 30, 0, 3600)),
    // L'impulsion ne suit pas le vent.
    tail: !emp && near ? shot.tail! : null,
  };
}

/**
 * Heure d'impact vue du serveur : le temps de vol restant compté depuis la
 * réception, borné entre 0 et le temps de vol (l'horloge du tireur peut
 * différer). Pur.
 */
export function impactAtMs(shot: Pick<BsmShot, 'time' | 'firedAt'>, receivedAt: number): number {
  const flight = Math.max(0, (shot.time ?? 0) * 1000);
  const spent = shot.firedAt !== undefined ? receivedAt - shot.firedAt : 0;
  return receivedAt + Math.min(flight, Math.max(0, flight - spent));
}

/** Un tir trop ancien (déjà tombé depuis longtemps) n'est que de l'historique : pas d'alerte. Pur. */
export function isStaleShot(shot: Pick<BsmShot, 'time' | 'firedAt'>, receivedAt: number, graceMs = 10_000): boolean {
  if (shot.firedAt === undefined) return false;
  return shot.firedAt + (shot.time ?? 0) * 1000 < receivedAt - graceMs;
}
