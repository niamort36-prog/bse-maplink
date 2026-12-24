import { UNIT_SYMBOLS } from './orbat.js';
import { patchOf } from './patch.js';
import { z } from 'zod';
import { BASEMAP_IDS, GAME_STATUSES } from './game.js';
import { flagRulesSchema, gameModeSchema } from './flags.js';
import { escortRulesSchema } from './escort.js';
import { rushRulesSchema } from './rush.js';
import { brRulesSchema } from './br.js';
import { commandRulesSchema } from './command.js';
import { mortarLinkSchema } from './mortar.js';
import { medicLinkSchema } from './medic.js';

/* Schémas d'échange de l'API publique (§10). */

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Couleur attendue au format #RRGGBB.');

export const polygonSchema = z.object({
  type: z.literal('Polygon'),
  coordinates: z.array(z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(4)).min(1),
});
export type Polygon = z.infer<typeof polygonSchema>;

export const gameSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  status: z.enum(GAME_STATUSES),
  timezone: z.string(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  bounds: polygonSchema.nullable(),
  defaultBasemap: z.enum(BASEMAP_IDS),
  retentionDays: z.number().int(),
  /** Fin de la partie : départ de la durée de conservation (§9). */
  endedAt: z.string().nullable(),
  /** Effacement automatique prévu (fin + conservation), null tant que la partie n'est pas finie. */
  purgeAt: z.string().nullable(),
  /** Sous ce zoom, les membres se replient en symboles d'escouade (§4.4). */
  aggregationZoom: z.number(),
  quickMessages: z.array(z.string()),
  /** Modes de jeu activés (D71). */
  modes: z.array(gameModeSchema),
  /** Règles de la capture de drapeaux (D72). */
  flagRules: flagRulesSchema,
  /** Mode « escorte » (D77). */
  escortRules: escortRulesSchema,
  /** Mode « Ruée » (D87). */
  rushRules: rushRulesSchema,
  /** Mode « Battle Royale » (D99). */
  brRules: brRulesSchema,
  /** Économie de perks (D88). */
  commandRules: commandRulesSchema,
  /** Connecteur BravoSierraMortar (D79). */
  mortarLink: mortarLinkSchema,
  /** Connecteur BSE Médical (D103). */
  medicLink: medicLinkSchema,
  /** Outils retirés aux joueurs (profils d'options, D95). */
  disabledFeatures: z.array(playerFeatureSchema),
  createdAt: z.string(),
});
export type Game = z.infer<typeof gameSchema>;

/** Partie dans la liste de la console (D118) : de quoi remplir sa carte. */
export const gameListItemSchema = gameSchema.extend({
  /** Date de la photo de la partie, null sans photo (`GET /games/:id/cover`). */
  coverAt: z.string().nullable(),
  teamCount: z.number().int(),
  playerCount: z.number().int(),
});
export type GameListItem = z.infer<typeof gameListItemSchema>;

/** Photo d'une partie (D118) : l'appareil la réduit avant l'envoi. */
export const COVER_MAX_BYTES = 1024 * 1024;
export const gameCoverSchema = z.object({ image: z.base64().max(Math.ceil((COVER_MAX_BYTES * 4) / 3) + 4) });

export const createGameSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(4000).default(''),
});

export const updateGameSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().max(4000),
    timezone: z.string().min(1).max(64),
    startsAt: z.iso.datetime({ offset: true }).nullable(),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
    bounds: polygonSchema.nullable(),
    defaultBasemap: z.enum(BASEMAP_IDS),
    retentionDays: z.number().int().min(1).max(3650),
    aggregationZoom: z.number().min(10).max(20),
    quickMessages: z.array(z.string().trim().min(1).max(60)).max(12),
    modes: z.array(gameModeSchema).max(10),
    flagRules: flagRulesSchema,
    escortRules: escortRulesSchema,
    rushRules: rushRulesSchema,
    brRules: brRulesSchema,
    commandRules: commandRulesSchema,
    mortarLink: mortarLinkSchema,
    medicLink: medicLinkSchema,
    disabledFeatures: z.array(playerFeatureSchema).max(20),
  })
  .partial();
export type UpdateGameInput = z.infer<typeof updateGameSchema>;

export const statusChangeSchema = z.object({ status: z.enum(GAME_STATUSES) });

export const teamSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  name: z.string(),
  color: z.string(),
  defaultSidc: z.string().nullable(),
});
export type Team = z.infer<typeof teamSchema>;

export const teamInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  color: hexColor.default('#A48323'),
  defaultSidc: z.string().max(30).nullable().default(null),
});
export const teamPatchSchema = patchOf(teamInputSchema);

export const rankSchema = z.object({ level: z.number().int().min(2).max(5), label: z.string() });
export type Rank = z.infer<typeof rankSchema>;
export const ranksInputSchema = z.array(z.object({ level: z.number().int().min(2).max(5), label: z.string().trim().min(1).max(40) })).min(1).max(4);

export const unitSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  parentId: z.uuid().nullable(),
  kind: z.string(),
  name: z.string(),
  radioFrequency: z.string().nullable(),
  leaderMembershipId: z.uuid().nullable(),
  symbol: z.string(),
  color: z.string().nullable(),
});
export type Unit = z.infer<typeof unitSchema>;

export const unitInputSchema = z.object({
  teamId: z.uuid(),
  parentId: z.uuid().nullable().default(null),
  kind: z.enum(['section', 'squad', 'team']).default('squad'),
  name: z.string().trim().min(1).max(60),
  radioFrequency: z.string().trim().max(20).nullable().default(null),
  symbol: z.enum(UNIT_SYMBOLS).default('infantry'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().default(null),
});

export const inviteSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  teamId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  level: z.number().int(),
  /** Invitation Marshall (arbitre, D93). */
  marshal: z.boolean(),
  /** Jeton complet : renvoyé seulement à qui a le droit de réafficher le QR. */
  token: z.string(),
  expiresAt: z.string().nullable(),
  maxUses: z.number().int().nullable(),
  uses: z.number().int(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Invite = z.infer<typeof inviteSchema>;

export const createInviteSchema = z.object({
  teamId: z.uuid().nullable().default(null),
  unitId: z.uuid().nullable().default(null),
  level: z.number().int().min(1).max(5),
  /** Marshall (arbitre, D93) : orga seulement, sans équipe ni unité ; `level` ignoré. */
  marshal: z.boolean().default(false),
  expiresAt: z.iso.datetime({ offset: true }).nullable().default(null),
  maxUses: z.number().int().min(1).max(1000).nullable().default(null),
});
export type CreateInviteInput = z.input<typeof createInviteSchema>;

export const invitePreviewSchema = z.object({
  gameName: z.string(),
  gameStatus: z.enum(GAME_STATUSES),
  teamName: z.string().nullable(),
  unitName: z.string().nullable(),
  level: z.number().int(),
  rankLabel: z.string(),
  marshal: z.boolean(),
});
export type InvitePreview = z.infer<typeof invitePreviewSchema>;

export { INDIVIDUAL_ROLES } from './roles.js';
import { INDIVIDUAL_ROLES } from './roles.js';
import { playerFeatureSchema } from './features.js';
export const individualRoleSchema = z.enum(INDIVIDUAL_ROLES);

/** Le pseudo n'est exigé que d'un joueur : un co-orga rejoint avec son compte. */
export const acceptInviteSchema = z.object({
  nickname: z.string().trim().min(2, 'Le pseudo doit faire au moins 2 caractères.').max(30).optional(),
  callsign: z.string().trim().max(20).nullable().default(null),
  individualRole: individualRoleSchema.default('rifleman'),
});
export type AcceptInviteInput = z.input<typeof acceptInviteSchema>;

/**
 * Sortie rapide (D59) : depuis la carte libre, sans compte ni console. Le
 * créateur devient commandant d'une partie à une seule équipe et invite ses
 * amis par QR. Pas d'orga, donc ni perks, ni faction adverse, ni zones.
 */
export const QUICK_GAME_HOURS = 72;
export const createQuickGameSchema = z.object({
  nickname: z.string().trim().min(2, 'Le pseudo doit faire au moins 2 caractères.').max(30),
  callsign: z.string().trim().max(20).nullable().default(null),
  individualRole: individualRoleSchema.default('leader'),
  /** Nom du groupe ; par défaut « Groupe de <pseudo> ». */
  name: z.string().trim().max(60).optional(),
});
export type CreateQuickGameInput = z.input<typeof createQuickGameSchema>;

export const playerProfileSchema = z.object({
  membershipId: z.uuid(),
  playerId: z.uuid(),
  nickname: z.string(),
  callsign: z.string().nullable(),
  individualRole: individualRoleSchema,
  level: z.number().int(),
  rankLabel: z.string(),
  game: z.object({
    id: z.uuid(),
    name: z.string(),
    status: z.enum(GAME_STATUSES),
    bounds: polygonSchema.nullable(),
    defaultBasemap: z.enum(BASEMAP_IDS),
    /** Sortie rapide (D59) : sans orga, une seule équipe, effacée à `expiresAt`. */
    quick: z.boolean(),
    /** Sandbox (D125) : sortie sans compte aussi (`quick` vrai), pour dessiner un plan ; ni positions, ni replay. */
    sandbox: z.boolean().optional(),
    /** Sandbox ouvert depuis une partie (D126) : la partie qu'il prépare. */
    parentId: z.uuid().nullable().optional(),
    expiresAt: z.string().nullable(),
  }),
  team: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  unit: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Marshall (arbitre, D93) et sa visibilité sur la carte des joueurs. */
  marshal: z.boolean().optional(),
  marshalVisible: z.boolean().optional(),
});
export type PlayerProfile = z.infer<typeof playerProfileSchema>;

export const acceptInviteResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('player'), token: z.string(), profile: playerProfileSchema }),
  z.object({ kind: z.literal('orga'), gameId: z.uuid() }),
]);
export type AcceptInviteResponse = z.infer<typeof acceptInviteResponseSchema>;

export const memberSchema = z.object({
  membershipId: z.uuid(),
  nickname: z.string(),
  callsign: z.string().nullable(),
  individualRole: z.string(),
  level: z.number().int(),
  teamId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  status: z.string(),
  joinedAt: z.string(),
});
export type Member = z.infer<typeof memberSchema>;
