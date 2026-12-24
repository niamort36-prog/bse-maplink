import { z } from 'zod';
import { patchOf } from './patch.js';
import { FILL_PATTERNS, LINE_PATTERNS, mapGeometrySchema, GEOMETRY_OF_KIND } from './map-objects.js';
import { LEVEL } from './roles.js';
import { gridProblem } from './grid.js';

/*
 * Zones et géofences (§3.3). Dessinées par l'orga. Visibilité par équipe ;
 * déclencheurs d'entrée/sortie évalués par le serveur, qui alerte les
 * destinataires choisis. Les déclencheurs ne sont jamais envoyés aux joueurs.
 */

export const ZONE_SHAPES = ['polygon', 'rectangle', 'circle', 'line'] as const;
export type ZoneShape = (typeof ZONE_SHAPES)[number];

/** Types de zone (§3.3). Registre : en ajouter un ne touche pas au cœur. */
export const ZONE_TYPES = ['visual', 'playArea', 'forbidden', 'respawn', 'objective', 'safe', 'grid'] as const;
export type ZoneType = (typeof ZONE_TYPES)[number];

/** Couleur proposée par défaut pour chaque type. */
export const ZONE_TYPE_COLORS: Record<ZoneType, string> = {
  visual: '#FFD24D',
  playArea: '#FFFFFF',
  forbidden: '#E02424',
  respawn: '#2EA043',
  objective: '#F5A623',
  safe: '#4DA3FF',
  grid: '#1A1A1A',
};

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const zoneStyleSchema = z.object({
  color: hexColor.default('#FFD24D'),
  fillOpacity: z.number().min(0).max(1).default(0.15),
  width: z.number().min(1).max(12).default(2),
  dashed: z.boolean().default(false),
  pattern: z.enum(LINE_PATTERNS).default('none'),
  fillPattern: z.enum(FILL_PATTERNS).default('solid'),
  /** Icône optionnelle du catalogue, au centre de la zone. */
  iconKey: z.string().max(80).nullable().default(null),
  /** Rayon d'un cercle, en mètres. */
  radius: z.number().min(1).max(50_000).nullable().default(null),
  /** Quadrillage (type `grid`) : côté d'un carré, en mètres. */
  gridSize: z.number().int().min(1).max(50_000).nullable().default(null),
  /** Nom réservé aux orgas : les joueurs voient la zone sans son nom (ni sur la carte ni dans les alertes). */
  hideName: z.boolean().default(false),
});
export type ZoneStyle = z.infer<typeof zoneStyleSchema>;

/** Style enregistré avant l'ajout d'un champ : on complète avec les valeurs par défaut. */
export const zoneStyleWithDefaults = (raw: unknown): ZoneStyle => ({ ...zoneStyleSchema.parse({}), ...(raw as object) });

export const ZONE_VISIBILITY = ['all', 'teams', 'orga'] as const;
export const zoneVisibilitySchema = z.object({
  mode: z.enum(ZONE_VISIBILITY).default('all'),
  teamIds: z.array(z.uuid()).max(20).default([]),
});
export type ZoneVisibility = z.infer<typeof zoneVisibilitySchema>;

/** Variables utilisables dans le message d'alerte. */
export const ZONE_MESSAGE_VARS = ['joueur', 'equipe', 'zone', 'heure'] as const;

export const zoneTriggerSchema = z.object({
  id: z.uuid(),
  on: z.enum(['enter', 'exit']),
  /** Qui déclenche : tout le monde, certaines équipes, certains grades (niveaux). */
  who: z
    .object({
      mode: z.enum(['anyone', 'teams', 'levels']).default('anyone'),
      teamIds: z.array(z.uuid()).max(20).default([]),
      levels: z.array(z.number().int().min(LEVEL.commander).max(LEVEL.player)).max(5).default([]),
    })
    .default({ mode: 'anyone', teamIds: [], levels: [] }),
  /** Qui est alerté. */
  alert: z
    .object({
      orga: z.boolean().default(true),
      self: z.boolean().default(false),
      ownTeam: z.boolean().default(false),
      ownCommand: z.boolean().default(false),
      enemyTeams: z.boolean().default(false),
      enemyCommand: z.boolean().default(false),
      membershipIds: z.array(z.uuid()).max(20).default([]),
    })
    .default({ orga: true, self: false, ownTeam: false, ownCommand: false, enemyTeams: false, enemyCommand: false, membershipIds: [] }),
  message: z.string().trim().max(200).default('{joueur} ({equipe}) : {zone} à {heure}'),
  /** Anti-rebond : secondes passées dans le nouvel état avant de déclencher. */
  dwellSeconds: z.number().int().min(0).max(600).default(0),
  /** Délai minimal entre deux déclenchements pour un même joueur. */
  cooldownSeconds: z.number().int().min(0).max(3600).default(60),
});
export type ZoneTrigger = z.infer<typeof zoneTriggerSchema>;
export type ZoneTriggerInput = z.input<typeof zoneTriggerSchema>;

const zoneFields = {
  name: z.string().trim().min(1).max(60),
  shape: z.enum(ZONE_SHAPES),
  type: z.enum(ZONE_TYPES).default('visual'),
  geometry: mapGeometrySchema,
  style: zoneStyleSchema.default({ color: '#FFD24D', fillOpacity: 0.15, width: 2, dashed: false, pattern: 'none', fillPattern: 'solid', iconKey: null, radius: null, gridSize: null, hideName: false }),
  visibility: zoneVisibilitySchema.default({ mode: 'all', teamIds: [] }),
  triggers: z.array(zoneTriggerSchema).max(10).default([]),
};

/**
 * Règles du quadrillage (D58) : un rectangle, une taille de carré raisonnable,
 * pas de déclencheur (c'est un repère, pas une géofence). Null si valable.
 */
export function gridZoneProblem(z: { type: ZoneType; shape: ZoneShape; geometry: { type: string; coordinates: unknown }; style: { gridSize?: number | null }; triggers: readonly unknown[] }): string | null {
  if (z.type !== 'grid') return null;
  if (z.triggers.length > 0) return 'Un quadrillage n\'a pas de déclencheur.';
  const ring = z.shape === 'rectangle' && z.geometry.type === 'Polygon' ? (z.geometry.coordinates as [number, number][][])[0]! : null;
  return gridProblem(ring, z.style.gridSize ?? null);
}

/** Une forme de zone a la même géométrie que l'objet de carte du même nom. */
export const geometryOfShape = (s: ZoneShape) => GEOMETRY_OF_KIND[s];

export const zoneInputSchema = z
  .object(zoneFields)
  .refine((z) => geometryOfShape(z.shape) === z.geometry.type, { message: 'Géométrie incompatible avec la forme.', path: ['geometry'] })
  .refine((z) => z.shape !== 'circle' || (z.style.radius ?? 0) > 0, { message: 'Un cercle a besoin d\'un rayon.', path: ['style', 'radius'] })
  .refine((z) => z.shape !== 'line' || z.triggers.length === 0, { message: 'Une ligne n\'a ni intérieur ni déclencheur.', path: ['triggers'] })
  .superRefine((z, ctx) => {
    const problem = gridZoneProblem(z);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['style', 'gridSize'] });
  });
export type ZoneInput = z.input<typeof zoneInputSchema>;

export const zonePatchSchema = z
  .object({
    name: zoneFields.name,
    type: z.enum(ZONE_TYPES),
    geometry: mapGeometrySchema,
    style: patchOf(zoneStyleSchema),
    visibility: zoneVisibilitySchema,
    triggers: z.array(zoneTriggerSchema).max(10),
  })
  .partial();
export type ZonePatch = z.infer<typeof zonePatchSchema>;

export const zoneSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  name: z.string(),
  shape: z.enum(ZONE_SHAPES),
  type: z.enum(ZONE_TYPES),
  geometry: mapGeometrySchema,
  style: zoneStyleSchema,
  visibility: zoneVisibilitySchema,
  /** Vide pour un joueur : la configuration des alertes reste à l'orga. */
  triggers: z.array(zoneTriggerSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Zone = z.infer<typeof zoneSchema>;

/** Alerte de zone reçue (§3.3). Sans coordonnées : seulement ce que dit le message. */
export const zoneAlertSchema = z.object({
  zoneId: z.uuid(),
  zoneName: z.string(),
  event: z.enum(['enter', 'exit']),
  message: z.string(),
  at: z.string(),
});
export type ZoneAlert = z.infer<typeof zoneAlertSchema>;

/** Entrée du journal d'événements (§3.7), lue par l'orga. */
export const journalEntrySchema = z.object({
  id: z.uuid(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()),
  occurredAt: z.string(),
  isKeyEvent: z.boolean(),
});
export type JournalEntry = z.infer<typeof journalEntrySchema>;

/* ---------- Règles pures ---------- */

export type ZoneViewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };

export function canSeeZone(viewer: ZoneViewer, visibility: ZoneVisibility): boolean {
  if (viewer.kind === 'orga') return true;
  if (visibility.mode === 'all') return true;
  if (visibility.mode === 'orga') return false;
  return viewer.teamId !== null && visibility.teamIds.includes(viewer.teamId);
}

/** Ce qu'un joueur reçoit d'une zone : sans les déclencheurs. */
export function zoneForViewer(zone: Zone, viewer: ZoneViewer): Zone {
  if (viewer.kind === 'orga') return zone;
  // Joueur : ni les déclencheurs ni, si l'orga l'a caché, le nom (filtré avant d'émettre, §0.5).
  return { ...zone, name: zone.style.hideName ? '' : zone.name, triggers: [] };
}

export interface TriggerSubject {
  teamId: string | null;
  level: number;
}

export function triggerApplies(trigger: ZoneTrigger, who: TriggerSubject): boolean {
  switch (trigger.who.mode) {
    case 'anyone':
      return true;
    case 'teams':
      return who.teamId !== null && trigger.who.teamIds.includes(who.teamId);
    case 'levels':
      return trigger.who.levels.includes(who.level);
  }
}

/** Remplace {joueur}, {equipe}, {zone}, {heure}. Variable inconnue : laissée telle quelle. */
export function renderZoneMessage(template: string, vars: Partial<Record<(typeof ZONE_MESSAGE_VARS)[number], string>>): string {
  return template.replace(/\{(\w+)\}/g, (all, key: string) => (vars as Record<string, string | undefined>)[key] ?? all);
}

/** Destinataires abstraits d'une alerte ; le serveur les traduit en rooms. */
export type AlertTarget =
  | { kind: 'orga' }
  | { kind: 'player'; membershipId: string }
  | { kind: 'team'; teamId: string }
  | { kind: 'command'; teamId: string };

export function alertTargets(trigger: ZoneTrigger, subject: { membershipId: string; teamId: string | null }, allTeamIds: readonly string[]): AlertTarget[] {
  const a = trigger.alert;
  const out: AlertTarget[] = [];
  if (a.orga) out.push({ kind: 'orga' });
  if (a.self) out.push({ kind: 'player', membershipId: subject.membershipId });
  if (subject.teamId) {
    if (a.ownTeam) out.push({ kind: 'team', teamId: subject.teamId });
    else if (a.ownCommand) out.push({ kind: 'command', teamId: subject.teamId });
  }
  for (const t of allTeamIds) {
    if (t === subject.teamId) continue;
    if (a.enemyTeams) out.push({ kind: 'team', teamId: t });
    else if (a.enemyCommand) out.push({ kind: 'command', teamId: t });
  }
  for (const id of a.membershipIds) out.push({ kind: 'player', membershipId: id });
  return out;
}

/**
 * Anti-rebond d'une géofence pour un joueur et une zone. `inside` est l'état
 * confirmé ; `pending` un changement observé mais pas encore assez long.
 * Premier relevé : on apprend l'état sans déclencher (un joueur déjà dans la
 * zone au lancement, ou après un redémarrage du serveur, n'« entre » pas).
 */
export interface FenceState {
  inside: boolean;
  pending: { inside: boolean; since: number } | null;
}

export function stepFence(state: FenceState | undefined, inside: boolean, now: number, dwellMs: number): { state: FenceState; event: 'enter' | 'exit' | null } {
  if (!state) return { state: { inside, pending: null }, event: null };
  if (inside === state.inside) return { state: { inside, pending: null }, event: null };
  const pending = state.pending && state.pending.inside === inside ? state.pending : { inside, since: now };
  if (now - pending.since >= dwellMs) return { state: { inside, pending: null }, event: inside ? 'enter' : 'exit' };
  return { state: { inside: state.inside, pending }, event: null };
}
