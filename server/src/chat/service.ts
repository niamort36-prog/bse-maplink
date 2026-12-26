import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  canReadMessage,
  canSendMessage,
  canSendOrder,
  channelOrderRecipients,
  isInSubtree,
  isOrgaAlert,
  LEVEL,
  REMOVED_MESSAGE_BODY,
  cleanText,
  type ChatActor,
  type GameStatus,
  type Message,
  type MessageFacts,
  type Order,
  type SendChannelOrder,
  type SendMessage,
  type SendOrder,
} from '@bse/shared';
import { memberships, messageReads, messages, orderRecipients, orders, players, units } from '../db/schema.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { rooms } from '../live/rooms.js';
import { loadUnits } from '../objects/service.js';

type Member = Extract<ChatActor, { kind: 'member' }>;

const REASONS: Record<string, string> = {
  NO_TEAM: 'Vous n\'êtes dans aucune équipe.',
  NO_UNIT: 'Vous n\'êtes dans aucune escouade.',
  NOT_COMMAND: 'Canal réservé au commandement.',
  ORGA_CHANNEL_ONLY: 'L\'orga et le Marshall écrivent dans les canaux orga et staff.',
  STAFF_ONLY: 'Canal réservé aux orgas et aux Marshalls.',
  RANK: 'Votre grade ne permet pas de donner des ordres.',
  OTHER_TEAM: 'Vous ne commandez pas cette équipe.',
  OUT_OF_BRANCH: 'Cette unité n\'est pas sous vos ordres.',
};

/** Les rooms autorisées à recevoir un message : jamais plus que ce que `canReadMessage` permet. */
export function messageAudience(m: MessageFacts & { gameId: string }): string[] {
  const list = [rooms.orga(m.gameId)];
  if (m.senderMembershipId) list.push(rooms.player(m.senderMembershipId));
  switch (m.channel) {
    case 'team':
      if (m.teamId) list.push(rooms.team(m.teamId));
      break;
    case 'unit':
      if (m.unitId) list.push(rooms.unit(m.unitId));
      break;
    case 'command':
      if (m.teamId) list.push(rooms.command(m.teamId));
      break;
    case 'orga':
      list.push(m.teamId ? rooms.team(m.teamId) : rooms.game(m.gameId));
      break;
    case 'dm':
      if (m.recipientMembershipId) list.push(rooms.player(m.recipientMembershipId));
      break;
    case 'staff':
      // La room orga compte aussi les Marshalls (D93) : c'est tout le staff.
      break;
  }
  return list;
}

/** Les Marshalls sont dans la room orga mais ne lisent que les canaux orga et staff (D93). */
export const marshalsSee = (m: Pick<Message, 'channel'>) => m.channel === 'orga' || m.channel === 'staff';

const lonLat = (lon: number | null, lat: number | null) => (lon !== null && lat !== null ? { lon, lat } : null);

/** Même sujet pour l'arrêt et la reprise : la seconde notification remplace la première. */
const STOP_TAG = 'game-stop';

export class ChatService {
  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  private async nameOf(membershipId: string): Promise<string> {
    const [row] = await this.db
      .select({ name: sql<string>`coalesce(${players.callsign}, ${players.nickname})` })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(eq(memberships.id, membershipId));
    return row?.name ?? '?';
  }

  /** `keep` trie avant de lire les accusés, bien plus nombreux que les messages. */
  private async loadMessages(where: ReturnType<typeof eq>, limit: number, keep?: { limit: number; test: (m: typeof messages.$inferSelect) => boolean }): Promise<Message[]> {
    let rows = await this.db.select().from(messages).where(where).orderBy(desc(messages.createdAt)).limit(limit);
    if (keep) rows = rows.filter(keep.test).slice(0, keep.limit);
    if (rows.length === 0) return [];
    const reads = await this.db
      .select({ messageId: messageReads.messageId, membershipId: messageReads.membershipId })
      .from(messageReads)
      .where(inArray(messageReads.messageId, rows.map((r) => r.id)));
    const readBy = new Map<string, string[]>();
    for (const r of reads) {
      const list = readBy.get(r.messageId);
      if (list) list.push(r.membershipId);
      else readBy.set(r.messageId, [r.membershipId]);
    }
    return rows.reverse().map((r) => ({
      id: r.id,
      gameId: r.gameId,
      channel: r.channel as Message['channel'],
      teamId: r.teamId,
      unitId: r.unitId,
      recipientMembershipId: r.recipientMembershipId,
      senderMembershipId: r.senderMembershipId,
      senderName: r.senderName,
      body: r.body,
      position: lonLat(r.lon, r.lat),
      createdAt: r.createdAt.toISOString(),
      readBy: readBy.get(r.id) ?? [],
    }));
  }

  /** Un message visible par l'appelant (signalement, D108) ; null sinon. */
  async visible(gameId: string, id: string, actor: ChatActor): Promise<Message | null> {
    const [m] = await this.loadMessages(eq(messages.id, id), 1);
    if (!m || m.gameId !== gameId) return null;
    return canReadMessage(actor, m, await loadUnits(this.db, gameId)) ? m : null;
  }

  /** Retrait d'un message par l'orga (D108) : le texte est remplacé partout où il a été reçu. */
  async redact(gameId: string, id: string): Promise<void> {
    const [found] = await this.loadMessages(eq(messages.id, id), 1);
    if (!found || found.gameId !== gameId) return;
    await this.db.update(messages).set({ body: REMOVED_MESSAGE_BODY, lon: null, lat: null }).where(eq(messages.id, id));
    const [msg] = await this.loadMessages(eq(messages.id, id), 1);
    const to = this.app.io.to(messageAudience(msg!));
    (marshalsSee(msg!) ? to : to.except(rooms.marshal(gameId))).emit('message:new', msg!);
  }

  /** Derniers messages visibles par l'appelant, du plus ancien au plus récent. */
  async list(gameId: string, actor: ChatActor, limit = 300): Promise<Message[]> {
    const unitList = await loadUnits(this.db, gameId);
    return this.loadMessages(eq(messages.gameId, gameId), Math.max(limit, 2000), { limit, test: (m) => canReadMessage(actor, m as MessageFacts, unitList) });
  }

  async send(gameId: string, actor: ChatActor, input: SendMessage & { id: string }): Promise<Message> {
    const [existing] = await this.loadMessages(eq(messages.id, input.id), 1);
    if (existing) {
      const mine = actor.kind === 'member' ? existing.senderMembershipId === actor.membershipId : existing.senderMembershipId === null;
      if (existing.gameId === gameId && mine) return existing;
      throw conflict('Identifiant déjà utilisé.');
    }
    const verdict = canSendMessage(actor, input.channel);
    if (!verdict.ok) throw forbidden(REASONS[verdict.reason]);
    // Brouilleur adverse qui coupe le chat (§5.2, option orga) ; une alerte à l'orga passe toujours (D163).
    if (actor.kind === 'member' && !isOrgaAlert(input) && !actor.marshal && (await this.app.perks.chatJammed(gameId, actor.membershipId, actor.teamId))) {
      throw new HttpError(409, 'JAMMED', 'Brouillage : impossible d\'émettre depuis cette zone.');
    }

    let teamId: string | null;
    let unitId: string | null = null;
    let recipient: string | null = null;
    if (actor.kind === 'orga' || actor.marshal) {
      teamId = input.channel === 'staff' ? null : (input.teamId ?? null);
    } else {
      teamId = actor.teamId;
      if (input.channel === 'unit') unitId = actor.unitId;
      if (input.channel === 'dm') {
        recipient = input.recipientMembershipId ?? null;
        const [r] = await this.db
          .select({ teamId: memberships.teamId })
          .from(memberships)
          .where(and(eq(memberships.id, recipient!), eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
        if (!r || r.teamId !== actor.teamId || recipient === actor.membershipId) {
          throw new HttpError(400, 'VALIDATION', 'Destinataire introuvable dans votre équipe.');
        }
      }
    }
    await this.db.insert(messages).values({
      id: input.id,
      gameId,
      channel: input.channel,
      teamId,
      unitId,
      recipientMembershipId: recipient,
      senderMembershipId: actor.kind === 'member' ? actor.membershipId : null,
      senderName: actor.kind === 'member' ? await this.nameOf(actor.membershipId) : 'Orga',
      body: cleanText(input.body),
      lon: input.position?.lon ?? null,
      lat: input.position?.lat ?? null,
    });
    const [msg] = await this.loadMessages(eq(messages.id, input.id), 1);
    const to = this.app.io.to(messageAudience(msg!));
    (marshalsSee(msg!) ? to : to.except(rooms.marshal(gameId))).emit('message:new', msg!);
    this.app.push.send(
      gameId,
      messageAudience(msg!),
      { title: msg!.senderName, body: msg!.body, tag: `msg-${msg!.channel === 'dm' ? `dm:${msg!.senderMembershipId ?? '?'}` : msg!.channel}` },
      { from: msg!.senderMembershipId, except: marshalsSee(msg!) ? [] : [rooms.marshal(gameId)] },
    );
    this.app.bus.publish(gameId, 'message.created', { message: msg! });
    // Interception radio adverse (D84) : seulement les messages rapides, à l'envoi.
    if (actor.kind === 'member' && !actor.marshal) await this.app.perks.intercept(gameId, actor.teamId, actor.membershipId, input.body);
    return msg!;
  }

  /** Accusés de lecture : seulement sur des messages qu'on peut lire et qu'on n'a pas écrits. */
  async markRead(gameId: string, actor: Member, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const rows = await this.db.select().from(messages).where(and(eq(messages.gameId, gameId), inArray(messages.id, ids)));
    const unitList = await loadUnits(this.db, gameId);
    for (const r of rows) {
      if (r.senderMembershipId === actor.membershipId) continue;
      if (!canReadMessage(actor, r as Parameters<typeof canReadMessage>[1], unitList)) continue;
      const inserted = await this.db
        .insert(messageReads)
        .values({ messageId: r.id, membershipId: actor.membershipId })
        .onConflictDoNothing()
        .returning({ messageId: messageReads.messageId });
      if (inserted.length === 0) continue;
      const to = [rooms.orga(gameId), ...(r.senderMembershipId ? [rooms.player(r.senderMembershipId)] : [])];
      const target = this.app.io.to(to);
      (marshalsSee(r as Pick<Message, 'channel'>) ? target : target.except(rooms.marshal(gameId))).emit('message:read', { messageId: r.id, membershipId: actor.membershipId });
    }
  }

  /* ---------- Ordres ---------- */

  private async loadOrders(where: ReturnType<typeof eq>): Promise<Order[]> {
    const rows = await this.db
      .select({ o: orders, unitName: units.name })
      .from(orders)
      .leftJoin(units, eq(units.id, orders.unitId))
      .where(where)
      .orderBy(orders.createdAt);
    if (rows.length === 0) return [];
    const recips = await this.db
      .select({
        orderId: orderRecipients.orderId,
        membershipId: orderRecipients.membershipId,
        ackAt: orderRecipients.ackAt,
        name: sql<string>`coalesce(${players.callsign}, ${players.nickname})`,
      })
      .from(orderRecipients)
      .innerJoin(memberships, eq(memberships.id, orderRecipients.membershipId))
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(inArray(orderRecipients.orderId, rows.map((r) => r.o.id)));
    return rows.map(({ o, unitName }) => ({
      id: o.id,
      gameId: o.gameId,
      teamId: o.teamId,
      kind: o.kind,
      unitId: o.unitId,
      unitName,
      channel: o.channel as Order['channel'],
      senderMembershipId: o.senderMembershipId,
      senderName: o.senderName,
      body: o.body,
      position: lonLat(o.lon, o.lat),
      createdAt: o.createdAt.toISOString(),
      recipients: recips
        .filter((r) => r.orderId === o.id)
        .map((r) => ({ membershipId: r.membershipId, name: r.name, ackAt: r.ackAt?.toISOString() ?? null })),
    }));
  }

  /** L'orga, l'émetteur et les destinataires : le reste de la discussion ne le voit pas (D123). */
  private orderAudience(o: Order): string[] {
    return [
      rooms.orga(o.gameId),
      ...(o.senderMembershipId ? [rooms.player(o.senderMembershipId)] : []),
      ...o.recipients.map((r) => rooms.player(r.membershipId)),
    ];
  }

  /** Les Marshalls ne lisent pas les ordres (D93), sauf un arrêt de jeu, qui les concerne aussi. */
  private toOrderAudience(o: Order) {
    const to = this.app.io.to(this.orderAudience(o));
    return o.kind === 'order' ? to.except(rooms.marshal(o.gameId)) : to;
  }

  async listOrders(gameId: string, actor: ChatActor): Promise<Order[]> {
    const all = await this.loadOrders(eq(orders.gameId, gameId));
    if (actor.kind === 'orga') return all;
    return all.filter((o) => o.senderMembershipId === actor.membershipId || o.recipients.some((r) => r.membershipId === actor.membershipId));
  }

  /** Renvoi depuis la file hors ligne : l'ordre déjà enregistré, s'il est bien de l'appelant. */
  private async sentOrder(gameId: string, actor: ChatActor, id: string): Promise<Order | null> {
    const [existing] = await this.loadOrders(eq(orders.id, id));
    if (!existing) return null;
    const mine = actor.kind === 'member' ? existing.senderMembershipId === actor.membershipId : existing.senderMembershipId === null;
    if (existing.gameId === gameId && mine) return existing;
    throw conflict('Identifiant déjà utilisé.');
  }

  private teamMembers(gameId: string, teamId: string) {
    return this.db
      .select({ membershipId: memberships.id, teamId: memberships.teamId, unitId: memberships.unitId, level: memberships.level })
      .from(memberships)
      .where(and(eq(memberships.gameId, gameId), eq(memberships.teamId, teamId), isNull(memberships.removedAt)));
  }

  async sendOrder(gameId: string, actor: ChatActor, input: SendOrder & { id: string }): Promise<Order> {
    const existing = await this.sentOrder(gameId, actor, input.id);
    if (existing) return existing;
    const teamId = actor.kind === 'orga' ? input.teamId : actor.teamId;
    if (!teamId) throw new HttpError(400, 'VALIDATION', 'Équipe requise.');
    const unitList = await loadUnits(this.db, gameId);
    const unitId = input.unitId ?? null;
    if (unitId) {
      const [u] = await this.db.select({ teamId: units.teamId }).from(units).where(and(eq(units.id, unitId), eq(units.gameId, gameId)));
      if (!u || u.teamId !== teamId) throw notFound('Unité introuvable.');
    }
    const verdict = canSendOrder(actor, { teamId, unitId }, unitList);
    if (!verdict.ok) throw forbidden(REASONS[verdict.reason]);

    // L'ordre descend à toute l'unité visée et à ses sous-unités (§4.9).
    const recipients = (await this.teamMembers(gameId, teamId))
      .filter((m) => (unitId === null ? true : m.unitId !== null && isInSubtree(unitList, unitId, m.unitId)))
      .filter((m) => actor.kind === 'orga' || m.membershipId !== actor.membershipId)
      .map((m) => m.membershipId);
    if (recipients.length === 0) throw new HttpError(400, 'VALIDATION', 'Personne dans cette unité.');
    return this.createOrder(gameId, actor, input, { teamId, unitId, channel: null }, recipients);
  }

  /** Ordre donné dans une discussion (D122) : aux subordonnés qui lisent ce fil, dans les unités choisies (D123). */
  async sendChannelOrder(gameId: string, actor: ChatActor, input: SendChannelOrder & { id: string }): Promise<Order> {
    const existing = await this.sentOrder(gameId, actor, input.id);
    if (existing) return existing;
    if (actor.kind === 'orga' || !actor.teamId) throw forbidden(REASONS.NO_TEAM);
    if (actor.level >= LEVEL.player) throw forbidden(REASONS.RANK);
    const verdict = canSendMessage(actor, input.channel);
    if (!verdict.ok) throw forbidden(REASONS[verdict.reason]);
    const recipients = channelOrderRecipients(
      actor,
      input.channel,
      input.recipientMembershipId ?? null,
      await this.teamMembers(gameId, actor.teamId),
      await loadUnits(this.db, gameId),
      input.unitIds,
    );
    if (recipients.length === 0) throw new HttpError(400, 'VALIDATION', 'Personne sous vos ordres dans cette discussion.');
    const unitId = input.channel === 'unit' ? actor.unitId : null;
    return this.createOrder(gameId, actor, input, { teamId: actor.teamId, unitId, channel: input.channel }, recipients);
  }

  /** Arrêt de jeu (D142) : à tous les membres de la partie, sans équipe et Marshalls compris. Écrit avant la pause, pour qu'elle ne parte jamais seule. */
  async stopGame(gameId: string, input: { id: string; body: string }): Promise<Order> {
    const existing = await this.sentOrder(gameId, { kind: 'orga' }, input.id);
    if (existing) return existing;
    const all = await this.db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
    return this.createOrder(gameId, { kind: 'orga' }, { ...input, position: null }, { teamId: null, unitId: null, channel: null, kind: 'stop' }, all.map((m) => m.id));
  }

  /** Le jeu a repris (ou s'est terminé) : un arrêt pas encore accusé ne doit plus s'afficher. */
  async endStops(gameId: string, to: GameStatus): Promise<void> {
    const ended = await this.db.update(orders).set({ kind: 'stopEnded' }).where(and(eq(orders.gameId, gameId), eq(orders.kind, 'stop'))).returning({ id: orders.id });
    // Remplace l'alerte encore affichée sur les téléphones dont l'app est fermée.
    if (ended.length) this.app.push.send(gameId, [rooms.game(gameId)], { title: to === 'running' ? 'Le jeu reprend' : 'Partie terminée', body: '', tag: STOP_TAG }, { urgent: true });
  }

  private async createOrder(
    gameId: string,
    actor: ChatActor,
    input: Pick<SendOrder, 'id' | 'body' | 'position'>,
    target: Pick<Order, 'teamId' | 'unitId' | 'channel'> & { kind?: Order['kind'] },
    recipients: string[],
  ): Promise<Order> {
    await this.db.transaction(async (tx) => {
      await tx.insert(orders).values({
        id: input.id,
        gameId,
        ...target,
        senderMembershipId: actor.kind === 'member' ? actor.membershipId : null,
        senderName: actor.kind === 'member' ? await this.nameOf(actor.membershipId) : 'Orga',
        body: cleanText(input.body),
        lon: input.position?.lon ?? null,
        lat: input.position?.lat ?? null,
      });
      if (recipients.length) await tx.insert(orderRecipients).values(recipients.map((membershipId) => ({ orderId: input.id, membershipId })));
    });
    const [order] = await this.loadOrders(eq(orders.id, input.id));
    this.toOrderAudience(order!).emit('order:new', order!);
    const stop = order!.kind === 'stop';
    this.app.push.send(
      gameId,
      recipients.map(rooms.player),
      { title: stop ? 'Arrêt de jeu' : `Ordre — ${order!.senderName}`, body: order!.body, tag: stop ? STOP_TAG : `order-${order!.id}` },
      { from: order!.senderMembershipId, urgent: stop },
    );
    this.app.bus.publish(order!.gameId, 'order.created', { order: order! });
    return order!;
  }

  async ackOrder(gameId: string, actor: Member, orderId: string): Promise<void> {
    const [order] = await this.loadOrders(eq(orders.id, orderId));
    if (!order || order.gameId !== gameId || !order.recipients.some((r) => r.membershipId === actor.membershipId)) {
      throw notFound('Ordre introuvable.');
    }
    const [row] = await this.db
      .update(orderRecipients)
      .set({ ackAt: new Date() })
      .where(and(eq(orderRecipients.orderId, orderId), eq(orderRecipients.membershipId, actor.membershipId), isNull(orderRecipients.ackAt)))
      .returning({ ackAt: orderRecipients.ackAt });
    if (!row?.ackAt) return; // déjà reçu : rien à rediffuser
    this.toOrderAudience(order).emit('order:ack', { orderId, membershipId: actor.membershipId, ackAt: row.ackAt.toISOString() });
  }
}
