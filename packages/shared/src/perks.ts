import { z } from 'zod';
import { distanceMeters } from './geo.js';
import { LEVEL } from './roles.js';
import { INDIVIDUAL_ROLES } from './schemas.js';

/*
 * Perks (§5) : modules déclarés dans un registre. Chaque perk a un schéma de
 * paramètres (réglés par l'orga, équipe par équipe), une durée et un effet
 * calculé par le serveur. En ajouter un = une entrée ici + son effet serveur.
 */

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** Qui voit l'icône du drone sur la carte (§5.1). */
export const DRONE_ICON_VISIBILITY = ['none', 'own', 'all', 'teams'] as const;

export const droneParamsSchema = z.object({
  /** Diamètre du cercle surveillé, en mètres. */
  diameter: z.number().min(20).max(4000).default(150),
  durationSec: z.number().int().min(10).max(3600).default(180),
  /** Toutes les combien de secondes les positions révélées sont rafraîchies. */
  refreshSec: z.number().int().min(2).max(120).default(10),
  /** Délai avant que le drone arrive sur zone. */
  arrivalSec: z.number().int().min(0).max(600).default(20),
  iconVisibility: z
    .object({ mode: z.enum(DRONE_ICON_VISIBILITY).default('own'), teamIds: z.array(z.uuid()).max(20).default([]) })
    .default({ mode: 'own', teamIds: [] }),
});
export type DroneParams = z.infer<typeof droneParamsSchema>;

export const jammerParamsSchema = z.object({
  radius: z.number().min(10).max(2000).default(100),
  durationSec: z.number().int().min(10).max(3600).default(300),
  /** Le lanceur d'un drone neutralisé est prévenu « signal perdu ». */
  notifyDroneOwner: z.boolean().default(true),
  /** Les adversaires présents dans la zone ne peuvent plus envoyer de message (désactivé par défaut). */
  disruptChat: z.boolean().default(false),
  /**
   * Les adversaires dans la zone perdent leur carte : marqueurs, dessins et
   * positions alliées masqués, parasites à l'écran (désactivé par défaut).
   */
  jamMap: z.boolean().default(false),
});
export type JammerParams = z.infer<typeof jammerParamsSchema>;

/**
 * Satellite : comme le drone, mais sur toute la carte, sans cercle. Il ne
 * peut pas être brouillé. Son passage est court et annoncé à l'avance.
 */
export const satelliteParamsSchema = z.object({
  durationSec: z.number().int().min(10).max(3600).default(60),
  refreshSec: z.number().int().min(2).max(120).default(15),
  /** Délai avant le passage du satellite. */
  arrivalSec: z.number().int().min(0).max(600).default(30),
});
export type SatelliteParams = z.infer<typeof satelliteParamsSchema>;

/** Verrou (D71) : un drapeau tenu par l'équipe ne peut plus être pris pendant un temps. */
export const flagLockParamsSchema = z.object({
  durationSec: z.number().int().min(10).max(3600).default(300),
});
export type FlagLockParams = z.infer<typeof flagLockParamsSchema>;

/** Alarme (D71) : l'équipe est prévenue quand un ennemi entre près de son drapeau. */
export const flagAlarmParamsSchema = z.object({
  radius: z.number().min(10).max(500).default(50),
  durationSec: z.number().int().min(10).max(3600).default(600),
});
export type FlagAlarmParams = z.infer<typeof flagAlarmParamsSchema>;

/**
 * Interception radio (D84) : pendant la durée, les messages rapides que les
 * adversaires envoient depuis le cercle sont recopiés à l'équipe lanceuse.
 * Un brouilleur adverse qui recoupe le cercle l'éteint.
 */
export const radioInterceptParamsSchema = z.object({
  radius: z.number().min(10).max(2000).default(150),
  durationSec: z.number().int().min(10).max(3600).default(300),
});
export type RadioInterceptParams = z.infer<typeof radioInterceptParamsSchema>;

/** Message rapide intercepté (D84) : le texte et l'heure, ni l'auteur ni sa position. */
export const interceptedMessageSchema = z.object({
  activationId: z.uuid(),
  body: z.string(),
  at: z.string(),
});
export type InterceptedMessage = z.infer<typeof interceptedMessageSchema>;

/** Le texte est-il l'un des messages rapides de la partie ? (D84) */
export function isQuickMessage(body: string, quickMessages: readonly string[]): boolean {
  const b = body.trim();
  return quickMessages.some((q) => q.trim() === b);
}

export const PERK_REGISTRY = {
  drone: { params: droneParamsSchema, icon: 'uav' },
  jammer: { params: jammerParamsSchema, icon: null },
  satellite: { params: satelliteParamsSchema, icon: null },
  flagLock: { params: flagLockParamsSchema, icon: null },
  flagAlarm: { params: flagAlarmParamsSchema, icon: null },
  radioIntercept: { params: radioInterceptParamsSchema, icon: null },
} as const;
export const PERK_IDS = ['drone', 'jammer', 'satellite', 'flagLock', 'flagAlarm', 'radioIntercept'] as const;
export type PerkId = (typeof PERK_IDS)[number];
export type PerkParams = { drone: DroneParams; jammer: JammerParams; satellite: SatelliteParams; flagLock: FlagLockParams; flagAlarm: FlagAlarmParams; radioIntercept: RadioInterceptParams };

/** Perks qui révèlent les ennemis à l'équipe lanceuse. */
export const REVEALING_PERKS: readonly PerkId[] = ['drone', 'satellite'];
/** Perks lancés sur un drapeau de l'équipe (D71) plutôt que sur un point de la carte. */
export const FLAG_PERKS: readonly PerkId[] = ['flagLock', 'flagAlarm'];
/** Perks qu'un brouilleur adverse qui les recouvre neutralise. */
export const JAMMABLE_PERKS: readonly PerkId[] = ['drone', 'flagLock', 'flagAlarm', 'radioIntercept'];

/** Délai d'arrivée et durée d'effet d'un perk, en secondes. */
export function perkTiming(id: PerkId, params: unknown): { arrivalSec: number; durationSec: number } {
  if (id === 'jammer' || id === 'flagLock' || id === 'flagAlarm' || id === 'radioIntercept') return { arrivalSec: 0, durationSec: perkParams(id, params).durationSec };
  const p = perkParams(id, params);
  return { arrivalSec: p.arrivalSec, durationSec: p.durationSec };
}

export const perkIdSchema = z.enum(PERK_IDS);

/** Paramètres d'un perk, complétés par leurs valeurs par défaut. */
export function perkParams<P extends PerkId>(id: P, raw: unknown): PerkParams[P] {
  return PERK_REGISTRY[id].params.parse(raw ?? {}) as PerkParams[P];
}

/** Rayon d'effet d'un perk, en mètres ; 0 pour le satellite, qui couvre toute la carte. */
export function perkRadius(id: PerkId, params: unknown): number {
  if (id === 'satellite' || id === 'flagLock') return 0;
  if (id === 'flagAlarm') return perkParams('flagAlarm', params).radius;
  if (id === 'radioIntercept') return perkParams('radioIntercept', params).radius;
  return id === 'drone' ? perkParams('drone', params).diameter / 2 : perkParams('jammer', params).radius;
}

/* ---------- Dotations (§3.5) ---------- */

export const DEFAULT_PERK_LEVELS = [LEVEL.commander, LEVEL.captain, LEVEL.squadLeader];

export const perkGrantInputSchema = z.object({
  /** Nombre d'utilisations ; null = illimité. */
  uses: z.number().int().min(0).max(999).nullable().default(1),
  /** Grades (niveaux) autorisés à déclencher. */
  allowedLevels: z.array(z.number().int().min(LEVEL.commander).max(LEVEL.player)).min(1).max(4).default(DEFAULT_PERK_LEVELS),
  cooldownSec: z.number().int().min(0).max(7200).default(300),
  params: z.record(z.string(), z.unknown()).default({}),
});
export type PerkGrantInput = z.input<typeof perkGrantInputSchema>;

export const perkGrantSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  teamId: z.uuid(),
  perkId: perkIdSchema,
  uses: z.number().int().nullable(),
  allowedLevels: z.array(z.number().int()),
  cooldownSec: z.number().int(),
  params: z.record(z.string(), z.unknown()),
  /** Utilisations déjà consommées et fin du cooldown (calculées par le serveur). */
  used: z.number().int(),
  readyAt: z.string().nullable(),
});
export type PerkGrant = z.infer<typeof perkGrantSchema>;

export const activatePerkSchema = z.object({
  center: lonLat,
  /** Perks de drapeau (D71) : le drapeau visé, tenu par l'équipe. */
  flagId: z.uuid().optional(),
});

export const perkActivationSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  perkId: perkIdSchema,
  teamId: z.uuid(),
  /** Vide pour les adversaires : on ne révèle pas qui a lancé. */
  launchedBy: z.string().nullable(),
  center: lonLat,
  radius: z.number(),
  params: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  /** Perks de drapeau (D71) : le drapeau visé. */
  flagId: z.uuid().nullable(),
  /** Arrivée sur zone (drone) ; effet actif de startsAt à endsAt. */
  startsAt: z.string(),
  endsAt: z.string(),
  neutralizedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
});
export type PerkActivation = z.infer<typeof perkActivationSchema>;

/** Ennemi révélé par un drone : position et rôle (pour le symbole), rien de plus. */
export const revealedMemberSchema = z.object({
  membershipId: z.uuid(),
  teamId: z.uuid(),
  individualRole: z.enum(INDIVIDUAL_ROLES),
  lon: z.number(),
  lat: z.number(),
  recordedAt: z.string(),
});
export type RevealedMember = z.infer<typeof revealedMemberSchema>;

/* ---------- Règles pures ---------- */

export type ActivationRefusal = 'LEVEL' | 'QUOTA' | 'COOLDOWN';

/** Le grade, le quota et le cooldown permettent-ils de lancer ? */
export function activationRefusal(grant: { uses: number | null; allowedLevels: readonly number[]; cooldownSec: number }, level: number, used: number, lastAt: number | null, now: number): ActivationRefusal | null {
  if (!grant.allowedLevels.includes(level)) return 'LEVEL';
  if (grant.uses !== null && used >= grant.uses) return 'QUOTA';
  if (lastAt !== null && now - lastAt < grant.cooldownSec * 1000) return 'COOLDOWN';
  return null;
}

/** Fin du cooldown d'une dotation, ou null si prête. */
export function readyAt(cooldownSec: number, lastAt: number | null, now: number): number | null {
  if (lastAt === null) return null;
  const at = lastAt + cooldownSec * 1000;
  return at > now ? at : null;
}

export type PerkPhase = 'inbound' | 'active' | 'neutralized' | 'over';

export function perkPhase(a: { startsAt: string; endsAt: string; neutralizedAt: string | null; cancelledAt: string | null }, now: number): PerkPhase {
  if (a.cancelledAt || now >= Date.parse(a.endsAt)) return 'over';
  if (a.neutralizedAt) return 'neutralized';
  return now < Date.parse(a.startsAt) ? 'inbound' : 'active';
}

/** Deux cercles se recoupent-ils ? (§5.2 : drone dont la zone recoupe le brouilleur) */
export function circlesOverlap(a: { center: readonly [number, number]; radius: number }, b: { center: readonly [number, number]; radius: number }): boolean {
  const d = distanceMeters({ lon: a.center[0], lat: a.center[1] }, { lon: b.center[0], lat: b.center[1] });
  return d < a.radius + b.radius;
}

/** Un drone est neutralisé par un brouilleur adverse actif qui recoupe sa zone. */
export function jammedBy<T extends { teamId: string; center: readonly [number, number]; radius: number }>(drone: T, jammers: readonly T[]): T | null {
  return jammers.find((j) => j.teamId !== drone.teamId && circlesOverlap(drone, j)) ?? null;
}

/** Un point est-il dans un brouilleur adverse actif qui coupe la carte ? (§5.2, option `jamMap`) */
export function mapJammedAt<T extends { teamId: string; center: readonly [number, number]; radius: number; params: unknown }>(teamId: string, pos: readonly [number, number], jammers: readonly T[]): T | null {
  return jammers.find((j) => j.teamId !== teamId && perkParams('jammer', j.params).jamMap && circlesOverlap({ center: pos, radius: 0 }, j)) ?? null;
}

/** Qui voit un perk (son icône, son cercle) : l'orga et l'équipe lanceuse toujours ; d'autres selon les réglages. */
export function perkAudienceTeams(a: { perkId: PerkId; teamId: string; params: unknown }, allTeamIds: readonly string[]): string[] {
  if (a.perkId === 'drone') {
    const v = perkParams('drone', a.params).iconVisibility;
    if (v.mode === 'all') return [...allTeamIds];
    if (v.mode === 'teams') return [...new Set([a.teamId, ...v.teamIds])];
  }
  // Verrou : tout le monde voit le cadenas sur le drapeau (l'alarme, elle, reste secrète).
  if (a.perkId === 'flagLock') return [...allTeamIds];
  // Drone « personne » : l'icône est cachée, mais l'équipe lanceuse garde son cercle et le compte à rebours.
  return [a.teamId];
}
