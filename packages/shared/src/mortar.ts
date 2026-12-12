import { z } from 'zod';

/*
 * Connecteur BravoSierraMortar (D79). BSM simule des tirs de mortier longue
 * distance ; ses sessions vivent dans une base Firebase, par code de session,
 * avec deux mortiers (« blue », « red »). L'orga relie une session à sa partie
 * et associe chaque mortier à une équipe : le serveur lit la session, montre le
 * mortier à son équipe, la trajectoire des tirs à l'équipe qui tire, la zone
 * d'impact à tous, et prévient chaque joueur pris dans la zone.
 */

export const BSM_TEAMS = ['blue', 'red'] as const;
export type BsmTeam = (typeof BSM_TEAMS)[number];

/** Code de session BSM : sert de chemin dans la base Firebase, donc sans « . # $ [ ] / ». */
export const bsmSessionSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Code de session : lettres, chiffres, « - » ou « _ », 64 caractères au plus.');

export const mortarLinkSchema = z.object({
  enabled: z.boolean().default(false),
  session: z.union([bsmSessionSchema, z.literal('')]).default(''),
  /** Équipe de la partie associée à chaque mortier de BSM (null = mortier ignoré). */
  teams: z.object({ blue: z.uuid().nullable().default(null), red: z.uuid().nullable().default(null) }).default({ blue: null, red: null }),
  /** Le joueur touché passe aussi au statut « touché ». */
  hitSetsStatus: z.boolean().default(false),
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
});
export type BsmShot = z.infer<typeof bsmShotSchema>;

/** Rayon d'effet d'un obus : celui que BSM dessine (20 m par unité de charge). Pur. */
export const impactRadius = (tnt: number | undefined) => (tnt && tnt > 0 ? tnt : 1) * 20;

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
