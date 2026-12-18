import { canSendOrder, type ChatActor, type Message, type Order, type SendMessage, type SendOrder } from '@bse/shared';

/*
 * Règles d'affichage du chat, pures et testées. Le serveur a déjà filtré ce
 * que l'on reçoit : ici on ne fait que ranger.
 */

/** Fil de discussion : un canal, ou une conversation privée avec quelqu'un. */
export type ThreadKey = 'team' | 'unit' | 'command' | 'orga' | 'staff' | `dm:${string}`;

export type ShownMessage = Message & { pending?: boolean };

export interface PendingSend {
  type: 'message' | 'order';
  gameId: string;
  body: (SendMessage | SendOrder) & { id: string };
  at: number;
}

export function threadOf(m: Pick<Message, 'channel' | 'senderMembershipId' | 'recipientMembershipId'>, me: string | null): ThreadKey {
  if (m.channel !== 'dm') return m.channel;
  const other = m.senderMembershipId === me ? m.recipientMembershipId : m.senderMembershipId;
  return `dm:${other ?? '?'}`;
}

export function isUnread(m: Message, me: string | null): boolean {
  if (me === null) return false;
  return m.senderMembershipId !== me && !m.readBy.includes(me);
}

/** Messages du serveur + envois en attente (affichés tout de suite, marqués « en attente »). */
export function mergeMessages(
  server: readonly Message[],
  pending: readonly PendingSend[],
  gameId: string,
  me: { membershipId: string | null; name: string; teamId: string | null; unitId: string | null },
): ShownMessage[] {
  const known = new Set(server.map((m) => m.id));
  const extra: ShownMessage[] = pending
    .filter((p) => p.type === 'message' && p.gameId === gameId && !known.has(p.body.id))
    .map((p) => {
      const b = p.body as SendMessage & { id: string };
      return {
        id: b.id,
        gameId,
        channel: b.channel,
        teamId: b.teamId ?? me.teamId,
        unitId: b.channel === 'unit' ? me.unitId : null,
        recipientMembershipId: b.recipientMembershipId ?? null,
        senderMembershipId: me.membershipId,
        senderName: me.name,
        body: b.body,
        position: b.position ?? null,
        createdAt: new Date(p.at).toISOString(),
        readBy: [],
        pending: true,
      };
    });
  return [...server, ...extra].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function upsertMessage(list: readonly Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id);
  if (i === -1) return [...list, m];
  const next = list.slice();
  next[i] = m;
  return next;
}

export function applyRead(list: readonly Message[], r: { messageId: string; membershipId: string }): Message[] {
  return list.map((m) => (m.id === r.messageId && !m.readBy.includes(r.membershipId) ? { ...m, readBy: [...m.readBy, r.membershipId] } : m));
}

export function upsertOrder(list: readonly Order[], o: Order): Order[] {
  const i = list.findIndex((x) => x.id === o.id);
  if (i === -1) return [...list, o];
  const next = list.slice();
  next[i] = o;
  return next;
}

export function applyAck(list: readonly Order[], a: { orderId: string; membershipId: string; ackAt: string }): Order[] {
  return list.map((o) =>
    o.id !== a.orderId
      ? o
      : { ...o, recipients: o.recipients.map((r) => (r.membershipId === a.membershipId && !r.ackAt ? { ...r, ackAt: a.ackAt } : r)) },
  );
}

/** Ordres reçus dont je n'ai pas encore accusé réception. */
export function ordersToAck(list: readonly Order[], me: string | null): Order[] {
  return list.filter((o) => o.recipients.some((r) => r.membershipId === me && !r.ackAt));
}

/** Nœuds de l'arbre auxquels je peux donner un ordre (null = toute l'équipe). Même règle que le serveur. */
export function orderTargets(actor: ChatActor, teamId: string, units: ReadonlyArray<{ id: string; parentId: string | null; teamId: string; name: string }>) {
  const teamUnits = units.filter((u) => u.teamId === teamId);
  const targets: Array<{ unitId: string | null; name: string | null }> = [];
  if (canSendOrder(actor, { teamId, unitId: null }, teamUnits).ok) targets.push({ unitId: null, name: null });
  for (const u of teamUnits) if (canSendOrder(actor, { teamId, unitId: u.id }, teamUnits).ok) targets.push({ unitId: u.id, name: u.name });
  return targets;
}
