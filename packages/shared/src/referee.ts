import { z } from 'zod';

/*
 * Marshall (arbitre, D93) : invité par l'orga, sans équipe. Il voit toute la carte
 * (lecture seule), échange avec les orgas sur le canal « staff » et note les joueurs
 * ou les unités : bons points et avertissements, gardés au journal et au bilan.
 */

export const REFEREE_NOTE_KINDS = ['good', 'warning'] as const;
export type RefereeNoteKind = (typeof REFEREE_NOTE_KINDS)[number];

export const createRefereeNoteSchema = z
  .object({
    kind: z.enum(REFEREE_NOTE_KINDS),
    membershipId: z.uuid().nullable().default(null),
    unitId: z.uuid().nullable().default(null),
    note: z.string().trim().max(300).nullable().default(null),
  })
  .refine((n) => (n.membershipId === null) !== (n.unitId === null), {
    message: 'Choisissez un joueur ou une unité.',
    path: ['membershipId'],
  });
export type CreateRefereeNote = z.input<typeof createRefereeNoteSchema>;

export const refereeNoteSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  kind: z.enum(REFEREE_NOTE_KINDS),
  membershipId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  teamId: z.uuid().nullable(),
  /** Nom du joueur ou de l'unité notée, figé à la création. */
  targetName: z.string(),
  note: z.string().nullable(),
  /** « Orga » ou l'indicatif du Marshall. */
  byName: z.string(),
  createdAt: z.string(),
});
export type RefereeNote = z.infer<typeof refereeNoteSchema>;

export const marshalVisibilitySchema = z.object({ visible: z.boolean() });
