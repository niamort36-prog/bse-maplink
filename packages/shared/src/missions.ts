import { z } from 'zod';
import { COMMAND_MAX_LEVEL } from './chat.js';
import { isInSubtree, type UnitNode } from './orbat.js';

/*
 * Missions (D94) : préparées par l'orga (titre, description, objectifs, 2 photos,
 * point sur la carte), invisibles des joueurs tant qu'elles ne sont pas attribuées.
 * Attribuées à une équipe, à son commandement, à une unité ou à un joueur : les
 * destinataires sont figés à l'attribution et accusent réception, comme un ordre.
 * Épinglées en haut du canal correspondant jusqu'au verdict de l'orga (réussie ou
 * échouée), qui peut alors donner ou retirer des points à l'équipe.
 */

export const MISSION_TARGETS = ['team', 'command', 'unit', 'member'] as const;
export type MissionTarget = (typeof MISSION_TARGETS)[number];
export const MISSION_STATUSES = ['draft', 'assigned', 'success', 'failure'] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];

export const MISSION_MAX_PHOTOS = 2;
export const MISSION_MAX_OBJECTIVES = 10;

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const missionInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).default(''),
  objectives: z.array(z.string().trim().min(1).max(200)).max(MISSION_MAX_OBJECTIVES).default([]),
  photoIds: z.array(z.uuid()).max(MISSION_MAX_PHOTOS).default([]),
  /** Point de la mission : montré aux seuls destinataires, une fois attribuée. */
  position: lonLat.nullable().default(null),
});
export type MissionInput = z.input<typeof missionInputSchema>;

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

export const missionResolveSchema = z.object({
  result: z.enum(['success', 'failure']),
  /** Points de score (mode drapeaux) donnés (+) ou retirés (−) à l'équipe ; 0 = rien. */
  scoreDelta: z.number().int().min(-100_000).max(100_000).default(0),
  /** Points de commandement (économie de perks, D88) ; 0 = rien. */
  commandDelta: z.number().int().min(-100_000).max(100_000).default(0),
});
export type MissionResolve = z.input<typeof missionResolveSchema>;

export const missionSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  title: z.string(),
  description: z.string(),
  objectives: z.array(z.string()),
  photoIds: z.array(z.uuid()),
  position: lonLat.nullable(),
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
