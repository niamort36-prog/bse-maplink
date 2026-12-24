import { z } from 'zod';
import { COMMAND_MAX_LEVEL } from './chat.js';
import { isInSubtree, type UnitNode } from './orbat.js';
import { zoneForViewer, zoneSchema } from './zones.js';

/*
 * Missions (D94) : préparées par l'orga (titre, description, objectifs, 2 photos,
 * point sur la carte), invisibles des joueurs tant qu'elles ne sont pas attribuées.
 * Attribuées à une équipe, à son commandement, à une unité ou à un joueur : les
 * destinataires sont figés à l'attribution et accusent réception, comme un ordre.
 * Épinglées en haut du canal correspondant jusqu'au verdict de l'orga (réussie ou
 * échouée), qui peut alors donner ou retirer des points à l'équipe.
 *
 * D120 : phases dévoilées l'une après l'autre (photos et icônes comprises), départ
 * automatique, durée limitée, récompense prévue, compte rendu des joueurs.
 */

export const MISSION_TARGETS = ['team', 'command', 'unit', 'member'] as const;
export type MissionTarget = (typeof MISSION_TARGETS)[number];
export const MISSION_STATUSES = ['draft', 'assigned', 'success', 'failure'] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];
export type MissionAlertKind = 'new' | 'phase' | 'remind' | 'success' | 'failure';

/** Photos par bloc : au départ de la mission, et pour chaque phase (D120). */
export const MISSION_MAX_PHOTOS = 8;
export const MISSION_REPORT_MAX_PHOTOS = 4;
export const MISSION_MAX_OBJECTIVES = 10;
/** Icônes de carte par bloc, en plus du point de la mission. */
export const MISSION_MAX_ICONS = 12;

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** Icône du catalogue (onglets « Missions » et « Points ») posée pour les destinataires (D120). */
export const missionIconSchema = z.object({
  id: z.uuid(),
  iconKey: z.string().min(1).max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FFD24D'),
  label: z.string().trim().max(40).default(''),
  position: lonLat,
});
export type MissionIcon = z.infer<typeof missionIconSchema>;

/** Phase d'une mission : ses photos et ses icônes n'arrivent chez les joueurs qu'avec elle. */
export const missionPhaseInputSchema = z.object({
  id: z.uuid(),
  text: z.string().trim().min(1).max(200),
  photoIds: z.array(z.uuid()).max(MISSION_MAX_PHOTOS).default([]),
  icons: z.array(missionIconSchema).max(MISSION_MAX_ICONS).default([]),
});
export const missionPhaseSchema = missionPhaseInputSchema.extend({ doneAt: z.string().nullable() });
export type MissionPhase = z.infer<typeof missionPhaseSchema>;

export const missionAssignSchema = z
  .object({
    target: z.enum(MISSION_TARGETS),
    teamId: z.uuid(),
    unitId: z.uuid().nullable().default(null),
    membershipId: z.uuid().nullable().default(null),
  })
  .refine((a) => (a.target === 'unit') === (a.unitId !== null), { message: 'Choisissez l\'unité.', path: ['unitId'] })
  .refine((a) => (a.target === 'member') === (a.membershipId !== null), { message: 'Choisissez le joueur.', path: ['membershipId'] });
export type MissionAssign = z.input<typeof missionAssignSchema>;

/** Départ automatique d'un brouillon, une fois la partie en cours (D120). */
export const missionLaunchSchema = z.object({
  to: missionAssignSchema,
  when: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('time'), at: z.iso.datetime() }),
    z.object({ kind: z.literal('mission'), missionId: z.uuid(), result: z.enum(['success', 'failure', 'any']) }),
    z.object({ kind: z.literal('flag'), flagId: z.uuid(), teamId: z.uuid() }),
    z.object({ kind: z.literal('zone'), zoneId: z.uuid(), teamId: z.uuid() }),
  ]),
});
export type MissionLaunch = z.output<typeof missionLaunchSchema>;

const points = z.number().int().min(-100_000).max(100_000);

/** Les champs facultatifs absents gardent leur valeur (clients d'avant D120). */
export const missionInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).default(''),
  /** Forme simple des phases (textes seuls), ignorée si `phases` est donné. */
  objectives: z.array(z.string().trim().min(1).max(200)).max(MISSION_MAX_OBJECTIVES).default([]),
  phases: z.array(missionPhaseInputSchema).max(MISSION_MAX_OBJECTIVES).optional(),
  /** Une phase n'apparaît aux joueurs qu'une fois la précédente faite. */
  progressive: z.boolean().optional(),
  photoIds: z.array(z.uuid()).max(MISSION_MAX_PHOTOS).default([]),
  /** Point de la mission : montré aux seuls destinataires, une fois attribuée. */
  position: lonLat.nullable().default(null),
  /** Icônes visibles dès le départ de la mission. */
  icons: z.array(missionIconSchema).max(MISSION_MAX_ICONS).optional(),
  /** Zone de la partie montrée aux destinataires, même si elle leur est cachée d'habitude. */
  zoneId: z.uuid().nullable().optional(),
  /** Durée limitée, décomptée seulement partie en cours. */
  durationMin: z.number().int().min(1).max(1440).nullable().optional(),
  /** Temps écoulé : échouée d'office, sinon à juger par l'orga. */
  failOnTimeout: z.boolean().optional(),
  rewardScore: points.optional(),
  rewardCommand: points.optional(),
  launch: missionLaunchSchema.nullable().optional(),
});
export type MissionInput = z.input<typeof missionInputSchema>;

export const missionPhaseDoneSchema = z.object({ done: z.boolean() });

/** Compte rendu d'un chef : la mission passe « à juger ». */
export const missionReportInputSchema = z.object({
  text: z.string().trim().max(500).default(''),
  photoIds: z.array(z.uuid()).max(MISSION_REPORT_MAX_PHOTOS).default([]),
  position: lonLat.nullable().default(null),
});
export type MissionReportInput = z.input<typeof missionReportInputSchema>;
export const missionReportSchema = z.object({
  membershipId: z.uuid(),
  name: z.string(),
  at: z.string(),
  text: z.string(),
  photoIds: z.array(z.uuid()),
  position: lonLat.nullable(),
});
export type MissionReport = z.infer<typeof missionReportSchema>;

export const missionResolveSchema = z.object({
  result: z.enum(['success', 'failure']),
  /** Points de score (mode drapeaux) donnés (+) ou retirés (−) à l'équipe ; 0 = rien. */
  scoreDelta: points.default(0),
  /** Points de commandement (économie de perks, D88) ; 0 = rien. */
  commandDelta: points.default(0),
});
export type MissionResolve = z.input<typeof missionResolveSchema>;

export const missionSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  title: z.string(),
  description: z.string(),
  objectives: z.array(z.string()),
  photoIds: z.array(z.uuid()),
  phases: z.array(missionPhaseSchema),
  progressive: z.boolean(),
  position: lonLat.nullable(),
  icons: z.array(missionIconSchema),
  zoneId: z.uuid().nullable(),
  /** La zone elle-même, sans ses déclencheurs. */
  area: zoneSchema.nullable(),
  durationMin: z.number().int().nullable(),
  failOnTimeout: z.boolean(),
  /** Fin du temps ; null si la partie n'est pas en cours (décompte arrêté) ou sans limite. */
  dueAt: z.string().nullable(),
  /** Temps restant gardé pendant l'arrêt du décompte. */
  remainingMs: z.number().int().nullable(),
  rewardScore: z.number().int(),
  rewardCommand: z.number().int(),
  /** Départ automatique : orga seulement. */
  launch: missionLaunchSchema.nullable(),
  /** Destinataires qui valident les phases et envoient le compte rendu : les plus gradés. */
  leaderIds: z.array(z.uuid()),
  /** Compte rendu ; un joueur n'en reçoit que l'auteur et l'heure. */
  report: missionReportSchema.nullable(),
  status: z.enum(MISSION_STATUSES),
  target: z.enum(MISSION_TARGETS).nullable(),
  teamId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  membershipId: z.uuid().nullable(),
  /** Nom de l'unité ou du joueur visé, figé à l'attribution. */
  targetName: z.string().nullable(),
  recipients: z.array(z.object({ membershipId: z.uuid(), name: z.string(), ackAt: z.string().nullable() })),
  assignedAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  scoreDelta: z.number().int(),
  commandDelta: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Mission = z.infer<typeof missionSchema>;

/** Les membres qui reçoivent la mission. Pur ; même règle que les ordres pour une unité. */
export function missionRecipients(
  a: { target: MissionTarget; teamId: string; unitId: string | null; membershipId: string | null },
  members: ReadonlyArray<{ id: string; teamId: string | null; unitId: string | null; level: number }>,
  units: readonly UnitNode[],
): string[] {
  const team = members.filter((m) => m.teamId === a.teamId);
  switch (a.target) {
    case 'team':
      return team.map((m) => m.id);
    case 'command':
      return team.filter((m) => m.level <= COMMAND_MAX_LEVEL).map((m) => m.id);
    case 'unit':
      return team.filter((m) => m.unitId !== null && isInSubtree(units, a.unitId!, m.unitId)).map((m) => m.id);
    case 'member':
      return team.filter((m) => m.id === a.membershipId).map((m) => m.id);
  }
}

/** Fil du chat où la mission est épinglée chez le joueur : équipe, commandement ou escouade. */
export function missionThread(m: Pick<Mission, 'target'>): 'team' | 'command' | 'unit' {
  return m.target === 'command' ? 'command' : m.target === 'unit' ? 'unit' : 'team';
}

/** Épinglée tant que l'orga n'a pas rendu son verdict. */
export const missionOpen = (m: Pick<Mission, 'status'>) => m.status === 'assigned';

/** Assignée, et l'orga doit trancher : compte rendu reçu ou temps écoulé. */
export const missionToJudge = (m: Pick<Mission, 'status' | 'report' | 'durationMin' | 'remainingMs'>) =>
  m.status === 'assigned' && (m.report !== null || (m.durationMin !== null && m.remainingMs === 0));

/** Phase en cours : la première pas encore faite. */
export const currentPhase = (m: Pick<Mission, 'phases'>) => m.phases.find((p) => !p.doneAt) ?? null;

/** Ce qu'un destinataire a le droit de recevoir : jamais les phases à venir, ni le départ prévu, ni le texte des comptes rendus. */
export function missionForPlayer(m: Mission): Mission {
  const next = m.progressive ? m.phases.findIndex((p) => !p.doneAt) : -1;
  const phases = next === -1 ? m.phases : m.phases.slice(0, next + 1);
  return {
    ...m,
    phases,
    objectives: phases.map((p) => p.text),
    launch: null,
    area: m.area && zoneForViewer(m.area, { kind: 'member', teamId: m.teamId }),
    report: m.report && { ...m.report, text: '', photoIds: [], position: null },
  };
}

/** Icônes à dessiner : celles du départ, puis celles des phases reçues. */
export const missionIcons = (m: Pick<Mission, 'icons' | 'phases'>) => [...m.icons, ...m.phases.flatMap((p) => p.icons)];
