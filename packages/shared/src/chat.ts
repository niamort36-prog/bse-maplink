import { z } from 'zod';
import { LEVEL } from './roles.js';
import { isInSubtree, type UnitNode } from './orbat.js';

/*
 * Chat (§4.8) et ordres (§4.9). Toute la visibilité passe par les règles
 * pures ci-dessous, appliquées par le serveur avant d'émettre.
 */

/**
 * Canaux :
 * - team    : toute l'équipe ;
 * - unit    : l'escouade de l'émetteur et ses sous-unités ;
 * - command : commandement de l'équipe (commandant et capitaines) ;
 * - orga    : fil entre une équipe et l'orga (teamId null : annonce de l'orga à toutes les équipes) ;
 * - dm      : message privé entre deux membres de la même équipe ;
 * - staff   : orgas et Marshalls (arbitres, D93) entre eux, jamais aux joueurs.
 */
export const CHANNEL_KINDS = ['team', 'unit', 'command', 'orga', 'dm', 'staff'] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

/** Niveau maximal (inclus) pour le canal commandement : commandant et capitaines. */
export const COMMAND_MAX_LEVEL = LEVEL.captain;

export const DEFAULT_QUICK_MESSAGES = ['Contact !', 'Besoin médic', 'En position', 'RAS', 'Je me replie', 'Bien reçu'];

const lonLat = z.object({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) });

export const sendMessageSchema = z
  .object({
    /** Fourni par le client : un renvoi depuis la file hors ligne ne double pas le message. */
    id: z.uuid(),
    channel: z.enum(CHANNEL_KINDS),
    body: z.string().trim().min(1).max(500),
    /** Pour un message privé. */
    recipientMembershipId: z.uuid().nullable().default(null),
    /** Pour l'orga : l'équipe visée dans le canal orga (null = toutes). */
    teamId: z.uuid().nullable().default(null),
    position: lonLat.nullable().default(null),
  })
  .refine((m) => (m.channel === 'dm') === (m.recipientMembershipId !== null), {
    message: 'Un destinataire est requis pour un message privé, et seulement dans ce cas.',
    path: ['recipientMembershipId'],
  });
export type SendMessage = z.input<typeof sendMessageSchema>;

export const messageSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  channel: z.enum(CHANNEL_KINDS),
  teamId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  recipientMembershipId: z.uuid().nullable(),
  senderMembershipId: z.uuid().nullable(),
  /** Nom affiché : indicatif ou pseudo ; « Orga » pour un orga. */
  senderName: z.string(),
  body: z.string(),
  position: lonLat.nullable(),
  /** Horodatage serveur. */
  createdAt: z.string(),
  /** Membres ayant lu (accusés de lecture simples). */
  readBy: z.array(z.uuid()),
});
export type Message = z.infer<typeof messageSchema>;

export type ChatActor =
  | { kind: 'orga' }
  | { kind: 'member'; membershipId: string; teamId: string | null; unitId: string | null; level: number; marshal?: boolean };

export interface MessageFacts {
  channel: ChannelKind;
  teamId: string | null;
  unitId: string | null;
  recipientMembershipId: string | null;
  senderMembershipId: string | null;
}

/** Qui peut lire un message. L'orga lit tout (§3 : vue omnisciente). */
export function canReadMessage(actor: ChatActor, m: MessageFacts, units: readonly UnitNode[]): boolean {
  if (actor.kind === 'orga') return true;
  if (m.senderMembershipId === actor.membershipId) return true;
  // Le Marshall (D93) partage le canal orga (tous les fils équipe ↔ orga) et le staff, rien d'autre des équipes.
  if (actor.marshal) return m.channel === 'staff' || m.channel === 'orga';
  switch (m.channel) {
    case 'team':
      return m.teamId !== null && m.teamId === actor.teamId;
    case 'unit':
      return m.teamId === actor.teamId && m.unitId !== null && actor.unitId !== null && isInSubtree(units, m.unitId, actor.unitId);
    case 'command':
      return m.teamId === actor.teamId && actor.level <= COMMAND_MAX_LEVEL;
    case 'orga':
      return m.teamId === null || m.teamId === actor.teamId;
    case 'dm':
      return m.recipientMembershipId === actor.membershipId;
    case 'staff':
      return false;
  }
}

/**
 * Alerte d'un joueur à l'orga (D163) : un message du canal orga qui commence par ce repère, le même dans toutes les langues.
 * La console la montre à part ; un brouilleur ne l'arrête pas.
 */
export const ORGA_ALERT_PREFIX = '[ALERTE]';
export const isOrgaAlert = (m: { channel: ChannelKind; body: string }) => m.channel === 'orga' && m.body.startsWith(ORGA_ALERT_PREFIX);

export type SendVerdict = { ok: true } | { ok: false; reason: 'NO_TEAM' | 'NO_UNIT' | 'NOT_COMMAND' | 'ORGA_CHANNEL_ONLY' | 'STAFF_ONLY' };

/** Qui peut écrire où. L'orga et le Marshall écrivent dans le canal orga (annonces, réponses aux équipes) et le staff. */
export function canSendMessage(actor: ChatActor, channel: ChannelKind): SendVerdict {
  if (actor.kind === 'orga') return channel === 'orga' || channel === 'staff' ? { ok: true } : { ok: false, reason: 'ORGA_CHANNEL_ONLY' };
  if (actor.marshal) return channel === 'orga' || channel === 'staff' ? { ok: true } : { ok: false, reason: 'ORGA_CHANNEL_ONLY' };
  if (channel === 'staff') return { ok: false, reason: 'STAFF_ONLY' };
  if (actor.teamId === null) return { ok: false, reason: 'NO_TEAM' };
  if (channel === 'unit' && actor.unitId === null) return { ok: false, reason: 'NO_UNIT' };
  if (channel === 'command' && actor.level > COMMAND_MAX_LEVEL) return { ok: false, reason: 'NOT_COMMAND' };
  return { ok: true };
}

/* ---------- Ordres (§4.9) ---------- */

export const sendOrderSchema = z.object({
  id: z.uuid(),
  /** Équipe visée (obligatoire pour l'orga ; pour un membre, la sienne). */
  teamId: z.uuid().nullable().default(null),
  /** Nœud de l'arbre visé ; null = toute l'équipe. L'ordre descend à toutes les unités en dessous. */
  unitId: z.uuid().nullable().default(null),
  body: z.string().trim().min(1).max(500),
  position: lonLat.nullable().default(null),
});
export type SendOrder = z.input<typeof sendOrderSchema>;

/** Fils de discussion où un ordre peut être donné (D122) : tous les canaux d'équipe et les messages privés. */
export const ORDER_CHANNELS = ['team', 'unit', 'command', 'dm'] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

/** Ordre donné dans une discussion (D122) : il vise les subordonnés qui lisent ce fil. */
export const sendChannelOrderSchema = z
  .object({
    id: z.uuid(),
    channel: z.enum(ORDER_CHANNELS),
    /** Pour un ordre en privé. */
    recipientMembershipId: z.uuid().nullable().default(null),
    /** Unités choisies à l'envoi (D123), sans leurs sous-unités ; un élément null = les joueurs sans unité. Absent : tous. */
    unitIds: z.array(z.uuid().nullable()).min(1).max(200).nullable().default(null),
    body: z.string().trim().min(1).max(500),
    position: lonLat.nullable().default(null),
  })
  .refine((o) => (o.channel === 'dm') === (o.recipientMembershipId !== null), {
    message: 'Un destinataire est requis pour un ordre privé, et seulement dans ce cas.',
    path: ['recipientMembershipId'],
  });
export type SendChannelOrder = z.input<typeof sendChannelOrderSchema>;

/**
 * Arrêt de jeu (D142) : un ordre de l'orga à toute la partie, plein écran jusqu'à l'accusé. `stopEnded` : le jeu a
 * repris, il n'y a plus rien à montrer ni à accuser.
 */
export const ORDER_KINDS = ['order', 'stop', 'stopEnded'] as const;
export const stopGameSchema = z.object({ id: z.uuid(), body: z.string().trim().min(1).max(500) });

export const orderSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  /** null : toute la partie (arrêt de jeu). */
  teamId: z.uuid().nullable(),
  kind: z.enum(ORDER_KINDS).default('order'),
  unitId: z.uuid().nullable(),
  unitName: z.string().nullable(),
  /** Discussion où l'ordre a été donné (D122) ; null : donné à un nœud de l'arbre. */
  channel: z.enum(ORDER_CHANNELS).nullable(),
  senderMembershipId: z.uuid().nullable(),
  senderName: z.string(),
  body: z.string(),
  position: lonLat.nullable(),
  createdAt: z.string(),
  /** Destinataires figés à l'émission, avec leur accusé de réception. */
  recipients: z.array(z.object({ membershipId: z.uuid(), name: z.string(), ackAt: z.string().nullable() })),
});
export type Order = z.infer<typeof orderSchema>;

export type OrderVerdict = { ok: true } | { ok: false; reason: 'RANK' | 'OTHER_TEAM' | 'OUT_OF_BRANCH' };

/**
 * Qui peut donner un ordre à quel nœud : l'orga partout ; le commandant à
 * toute son équipe ; capitaine et chef de groupe à leur unité et en dessous ;
 * un joueur à personne.
 */
export function canSendOrder(actor: ChatActor, target: { teamId: string; unitId: string | null }, units: readonly UnitNode[]): OrderVerdict {
  if (actor.kind === 'orga') return { ok: true };
  if (actor.level >= LEVEL.player) return { ok: false, reason: 'RANK' };
  if (actor.teamId !== target.teamId) return { ok: false, reason: 'OTHER_TEAM' };
  if (actor.level <= LEVEL.commander) return { ok: true };
  if (!actor.unitId || !target.unitId || !isInSubtree(units, actor.unitId, target.unitId)) return { ok: false, reason: 'OUT_OF_BRANCH' };
  return { ok: true };
}

/**
 * Qui reçoit un ordre donné dans une discussion (D122) : les membres de l'équipe qui lisent ce fil et sont
 * d'un grade inférieur à l'émetteur. Dans « Équipe », seulement sa branche de l'arbre, sauf le commandant (D123).
 * `unitIds` : les unités choisies à l'envoi. Vide : l'ordre n'est pas permis ici.
 */
export function channelOrderRecipients(
  actor: ChatActor,
  channel: OrderChannel,
  recipientMembershipId: string | null,
  members: ReadonlyArray<{ membershipId: string; teamId: string | null; unitId: string | null; level: number }>,
  units: readonly UnitNode[],
  unitIds: ReadonlyArray<string | null> | null = null,
): string[] {
  if (actor.kind === 'orga' || actor.marshal || actor.level >= LEVEL.player || !canSendMessage(actor, channel).ok) return [];
  const facts: MessageFacts = {
    channel,
    teamId: actor.teamId,
    unitId: channel === 'unit' ? actor.unitId : null,
    recipientMembershipId,
    senderMembershipId: actor.membershipId,
  };
  const inBranch = (unitId: string | null) =>
    channel !== 'team' || actor.level <= LEVEL.commander || (actor.unitId !== null && unitId !== null && isInSubtree(units, actor.unitId, unitId));
  return members
    .filter((m) => m.teamId === actor.teamId && m.level > actor.level && canReadMessage({ ...m, kind: 'member' }, facts, units))
    .filter((m) => inBranch(m.unitId) && (!unitIds || unitIds.includes(m.unitId)))
    .map((m) => m.membershipId);
}
