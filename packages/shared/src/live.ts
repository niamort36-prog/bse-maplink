import type { ContentReport } from './moderation.js';
import type { Flag, FlagCapture, FlagCaptureEnded, Scoreboard } from './flags.js';
import type { EscortState } from './escort.js';
import type { RushState } from './rush.js';
import type { BrState, BrWarning } from './br.js';
import type { MapOverlay } from './overlay.js';
import type { CommandEntry } from './command.js';
import type { MortarShot } from './mortar.js';
import { z } from 'zod';
import type { RefereeNote } from './referee.js';
import type { Mission, MissionAlertKind } from './missions.js';
import { INDIVIDUAL_ROLES } from './schemas.js';
import type { MapObject } from './map-objects.js';
import type { Message, Order } from './chat.js';
import type { JournalEntry, Zone, ZoneAlert } from './zones.js';
import type { PerkActivation, RevealedMember } from './perks.js';
import type { Drone } from './drones.js';
import type { Stance, StanceState } from './stance.js';

/* Temps réel (§7) : ce qui circule entre le serveur et les clients. */

export const PLAYER_STATUSES = ['alive', 'hit', 'medic', 'out'] as const;
export const playerStatusSchema = z.enum(PLAYER_STATUSES);
export type PlayerStatus = z.infer<typeof playerStatusSchema>;

export const positionInputSchema = z.object({
  lon: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
  accuracy: z.number().min(0).max(100_000).nullable().default(null),
  heading: z.number().min(0).max(360).nullable().default(null),
  speed: z.number().min(0).max(1_000).nullable().default(null),
});
export type PositionInput = z.input<typeof positionInputSchema>;

/** Trace gardée pendant une coupure (§7) : `at` en ms, horloge serveur estimée par le client. */
export const positionBacklogSchema = z.object({
  points: z
    .array(
      z.object({
        lon: z.number().min(-180).max(180),
        lat: z.number().min(-90).max(90),
        at: z.number().int().positive(),
        accuracy: z.number().min(0).max(100_000).nullable().default(null),
        heading: z.number().min(0).max(360).nullable().default(null),
      }),
    )
    .max(1_200),
});
export type PositionBacklog = z.input<typeof positionBacklogSchema>;

export const livePositionSchema = z.object({
  lon: z.number(),
  lat: z.number(),
  accuracy: z.number().nullable(),
  heading: z.number().nullable(),
  /** Horodatage serveur, ISO. */
  recordedAt: z.string(),
});
export type LivePosition = z.infer<typeof livePositionSchema>;

export const liveMemberSchema = z.object({
  membershipId: z.uuid(),
  nickname: z.string(),
  callsign: z.string().nullable(),
  individualRole: z.enum(INDIVIDUAL_ROLES),
  level: z.number().int(),
  teamId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  status: playerStatusSchema,
  online: z.boolean(),
  position: livePositionSchema.nullable(),
  /** Marshall (arbitre, D93) : sans équipe, dessiné avec son propre symbole. */
  marshal: z.boolean().optional(),
});
export type LiveMember = z.infer<typeof liveMemberSchema>;

export const liveUnitSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  parentId: z.uuid().nullable(),
  kind: z.string(),
  name: z.string(),
  radioFrequency: z.string().nullable(),
  leaderMembershipId: z.uuid().nullable(),
  /** Symbole APP-6D de l'unité (UNIT_SYMBOLS) et couleur d'escouade. */
  symbol: z.string(),
  color: z.string().nullable(),
});
export type LiveUnit = z.infer<typeof liveUnitSchema>;

export const liveTeamSchema = z.object({ id: z.uuid(), name: z.string(), color: z.string() });
export type LiveTeam = z.infer<typeof liveTeamSchema>;

/** Photo de ce que l'appelant a le droit de voir, à l'instant serveur. */
export const liveSnapshotSchema = z.object({
  /** Outils retirés aux joueurs par l'orga (D95). */
  disabledFeatures: z.array(z.string()).optional(),
  gameId: z.uuid(),
  gameStatus: z.string(),
  serverTime: z.string(),
  /** Seuil de zoom sous lequel les membres se replient en symboles d'unité (§4.4). */
  aggregationZoom: z.number(),
  /** Messages rapides de la partie (§4.8), réglables par l'orga. */
  quickMessages: z.array(z.string()),
  /** `omniscient` pour l'orga ; sinon l'équipe du joueur. */
  view: z.union([z.literal('omniscient'), z.object({ teamId: z.uuid().nullable() })]),
  teams: z.array(liveTeamSchema),
  units: z.array(liveUnitSchema),
  members: z.array(liveMemberSchema),
});
export type LiveSnapshot = z.infer<typeof liveSnapshotSchema>;

/** Événements serveur → client. */
export interface ServerEvents {
  hello: (p: { serverTime: string }) => void;
  snapshot: (s: LiveSnapshot) => void;
  'member:position': (p: { membershipId: string; position: LivePosition }) => void;
  'member:status': (p: { membershipId: string; status: PlayerStatus }) => void;
  'member:presence': (p: { membershipId: string; online: boolean }) => void;
  'member:joined': (m: LiveMember) => void;
  /** Profil modifié (rôle, indicatif) : le membre entier, déjà filtré par audience. */
  'member:updated': (m: LiveMember) => void;
  'member:removed': (p: { membershipId: string }) => void;
  'game:status': (p: { gameId: string; status: string }) => void;
  /** Outils retirés aux joueurs changés par l'orga (D95). */
  'game:features': (p: { disabledFeatures: string[] }) => void;
  /** Marqueur ou dessin posé ou modifié, envoyé seulement à qui peut le voir. */
  'object:upserted': (o: MapObject) => void;
  /** Objet supprimé, ou qui n'est plus visible pour ce destinataire. */
  'object:removed': (p: { id: string }) => void;
  /** Drone de l'équipe (D65) : ajouté, déplacé, vidéo en direct ou non. */
  'drone:upserted': (d: Drone) => void;
  'drone:removed': (p: { id: string }) => void;
  /** L'ORBAT d'une équipe a changé : liste complète de ses unités. */
  'units:changed': (p: { teamId: string; units: LiveUnit[] }) => void;
  'message:new': (m: Message) => void;
  'message:read': (p: { messageId: string; membershipId: string }) => void;
  'order:new': (o: Order) => void;
  /** Accusé de réception, envoyé à l'émetteur de l'ordre et aux orgas. */
  'order:ack': (p: { orderId: string; membershipId: string; ackAt: string }) => void;
  /** Zone créée, modifiée, ou devenue visible pour ce destinataire (§3.3). */
  'zone:upserted': (z: Zone) => void;
  'zone:removed': (p: { id: string }) => void;
  /** Alerte d'entrée/sortie de zone, envoyée aux seuls destinataires choisis par l'orga. */
  'zone:alert': (a: ZoneAlert) => void;
  /** Nouvelle entrée du journal (orgas seulement). */
  'journal:new': (e: JournalEntry) => void;
  /** Perk lancé ou changé (neutralisé, annulé), envoyé aux équipes qui le voient (§5). */
  'perk:upserted': (a: PerkActivation) => void;
  /** Ennemis vus par un drone : liste complète à chaque rafraîchissement, à l'équipe lanceuse seulement. */
  'perk:reveal': (p: { activationId: string; members: RevealedMember[] }) => void;
  /** Les dotations de mon équipe ont changé (quota, cooldown, réglages) : à recharger. */
  'perk:grants': (p: { teamId: string }) => void;
  /** « Signal perdu » : mon drone vient d'être brouillé. */
  'perk:jammed': (p: { activationId: string }) => void;
  /** Interception radio (D84) : message rapide adverse capté, à l'équipe lanceuse seulement. */
  'perk:intercept': (p: { activationId: string; body: string; at: string }) => void;
  /** Ma carte est brouillée jusqu'à `until` (null : plus brouillée), D61. */
  'perk:mapJammed': (p: { until: string | null }) => void;
  'orga:alert': (p: { type: string; message: string; membershipId?: string }) => void;
  /** Drapeau posé, modifié ou pris (D71), envoyé à toute la partie (le QR aux orgas seulement). */
  'flag:upserted': (f: Flag) => void;
  'flag:removed': (p: { id: string }) => void;
  /** Mode de jeu activé ou retiré : relire les drapeaux. */
  'flags:changed': () => void;
  /** Alarme de drapeau (perk, D71) : un ennemi vient d'entrer près de notre drapeau. */
  'flag:alarm': (p: FlagAlarm) => void;
  /** Capture avec délai (D72) : lancée, en pause, reprise. */
  'flag:capture': (c: FlagCapture) => void;
  /** Capture terminée : drapeau pris, ou annulée (et pourquoi). */
  'flag:captureEnded': (p: FlagCaptureEnded) => void;
  /** Score de la capture de drapeaux (D76), visible de tous. */
  'score:update': (p: Scoreboard & { gameId: string }) => void;
  /** Escorte (D77) : état filtré pour la room qui le reçoit. */
  'escort:update': (p: EscortState & { gameId: string }) => void;
  /** Règles de l'escorte modifiées : chacun relit son état. */
  'escort:changed': () => void;
  /** Ruée (D87) : même état pour tous les joueurs ; l'orga reçoit en plus les effectifs dans la zone. */
  'rush:update': (p: RushState & { gameId: string }) => void;
  /** Battle Royale (D99) : état public (et liste des participants pour les orgas). */
  'br:update': (p: BrState & { gameId: string }) => void;
  /** Battle Royale : avertissement au seul joueur hors zone. */
  'br:warning': (p: BrWarning) => void;
  /** Images superposées (D100) : la liste complète que la room a le droit de voir. */
  'overlays:update': (p: { gameId: string; overlays: MapOverlay[] }) => void;
  /** Économie de perks (D88) : nouveau solde d'une équipe (son équipe et l'orga). */
  'command:update': (p: { gameId: string; teamId: string; points: number; entry: CommandEntry | null }) => void;
  'command:changed': () => void;
  /** BravoSierraMortar (D79) : position d'un mortier (son équipe et les orgas). */
  'mortar:position': (p: { gameId: string; bsmTeam: 'blue' | 'red'; teamId: string | null; position: [number, number]; updatedAt: string }) => void;
  /** Tir parti (équipe qui tire et orgas), puis impact (toute la partie). */
  'mortar:shot': (p: MortarShot & { gameId: string }) => void;
  'mortar:impact': (p: MortarShot & { gameId: string }) => void;
  /** Liaison modifiée : chacun relit l'état. */
  'mortar:changed': () => void;
  'medic:changed': () => void;
  'medic:treating': (e: { membershipId: string; active: boolean }) => void;
  /** Bon point ou avertissement d'un Marshall (D93), au joueur ou à l'unité notée. */
  'referee:note': (note: RefereeNote) => void;
  /** Mission (D94) : à l'orga, et aux seuls destinataires une fois attribuée. */
  'mission:upserted': (mission: Mission) => void;
  'mission:removed': (r: { id: string }) => void;
  /** À faire vibrer chez un destinataire (D120) : mission reçue, phase suivante, relance, verdict. */
  /** Dispositif du groupe (D121) : à chaque joueur, le sien (entier pour le chef, sa seule place pour un homme). */
  'stance:update': (s: StanceState) => void;
  /** Mon chef vient de me donner une place : à faire vibrer. */
  'stance:alert': (a: Pick<Stance, 'kind' | 'shape' | 'spacing'>) => void;
  /** Invité dans un sandbox de sa partie (D126). */
  'sandbox:invited': (s: { id: string; name: string; hostName: string }) => void;
  'mission:alert': (a: { id: string; title: string; kind: MissionAlertKind }) => void;
  /** Signalement nouveau ou traité (D108) : orgas seulement, jamais le Marshall. */
  'report:new': (r: ContentReport) => void;
}

export type FlagAlarm = { activationId: string; flagId: string | null; flagName: string; count: number; at: string };

export type Ack = (res: { ok: true } | { ok: false; code: string; message: string }) => void;

/** Événements client → serveur. */
export interface ClientEvents {
  position: (p: PositionInput, ack?: Ack) => void;
  /** Trace gardée hors ligne, envoyée au retour du réseau : historique seulement (replay), jamais diffusée. */
  'position:backlog': (p: PositionBacklog, ack?: Ack) => void;
  status: (p: { status: PlayerStatus }, ack?: Ack) => void;
  'orga:watch': (p: { gameId: string }, ack?: Ack) => void;
  sync: (p: Record<string, never>, ack?: Ack) => void;
  /** Page du navigateur cachée ou revenue (D144) : cachée, elle s'endort et les notifications viennent du serveur. */
  away: (p: { away: boolean }) => void;
  /** Relais Meshtastic (D73) : position ou statut d'un équipier entendu à la radio. */
  'mesh:relay': (p: unknown, ack?: Ack) => void;
}

/** Ce que le joueur peut changer lui-même (§4.4 : son symbole). */
export const updateMeSchema = z
  .object({
    callsign: z.string().trim().max(24).nullable(),
    individualRole: z.enum(INDIVIDUAL_ROLES),
  })
  .partial();
export type UpdateMe = z.infer<typeof updateMeSchema>;
