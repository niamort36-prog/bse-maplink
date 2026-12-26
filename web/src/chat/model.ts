import { canSendOrder, COMMAND_MAX_LEVEL, currentPhase, isInSubtree, missionOpen, missionThread, type ChatActor, type Message, type Mission, type Order, type SendChannelOrder, type SendMessage, type SendOrder } from '@bse/shared';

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
  /** Un ordre avec `channel` part dans une discussion (D122), sinon à un nœud de l'arbre. */
  body: (SendMessage | SendOrder | SendChannelOrder) & { id: string };
  at: number;
}

export function threadOf(m: Pick<Message, 'channel' | 'senderMembershipId' | 'recipientMembershipId'>, me: string | null): ThreadKey {
  if (m.channel !== 'dm') return m.channel;
  const other = m.senderMembershipId === me ? m.recipientMembershipId : m.senderMembershipId;
  return `dm:${other ?? '?'}`;
}

export type ShownOrder = Order & { pending?: boolean };

/**
 * Fil où ranger un ordre (D122). L'orga parle dans « Orga » ; un ordre donné à un nœud de l'arbre, ou dans un canal
 * que je n'ai plus (`tabs`), se lit avec mon escouade, sinon avec l'équipe.
 */
export function threadOfOrder(o: Order, me: string | null, tabs: readonly string[]): ThreadKey {
  if (o.channel === 'dm') return `dm:${o.senderMembershipId === me ? (o.recipients[0]?.membershipId ?? '?') : (o.senderMembershipId ?? '?')}`;
  const wanted = o.senderMembershipId === null ? 'orga' : (o.channel ?? (o.unitId ? 'unit' : 'team'));
  return tabs.includes(wanted) ? wanted : 'team';
}

/** Canaux du joueur, dans l'ordre des onglets. `noOrga` : sortie rapide (D59), personne ne lirait le canal orga. */
export function playerChannels(me: { level: number; hasUnit: boolean; noOrga?: boolean }): Array<'team' | 'unit' | 'command' | 'orga'> {
  return ['team', ...(me.hasUnit ? (['unit'] as const) : []), ...(me.level <= COMMAND_MAX_LEVEL ? (['command'] as const) : []), ...(me.noOrga ? [] : (['orga'] as const))];
}

/** Messages d'un fil, sans ceux des joueurs bloqués (D108). */
export const inThread = (messages: readonly ShownMessage[], thread: ThreadKey, me: string | null, blocked: readonly string[]) =>
  messages.filter((m) => threadOf(m, me) === thread && !(m.senderMembershipId && blocked.includes(m.senderMembershipId)));

/** Objectif du bandeau (D163) : la phase en cours de la dernière mission reçue, sinon le dernier ordre reçu. */
export function objectiveOf(missions: readonly Mission[], orders: readonly Order[], me: string | null, tabs: readonly string[]): { text: string; thread: ThreadKey } | null {
  const mission = missions.filter(missionOpen).sort((a, b) => Date.parse(a.assignedAt ?? '') - Date.parse(b.assignedAt ?? '')).at(-1);
  if (mission) return { text: currentPhase(mission)?.text ?? mission.title, thread: missionThread(mission) };
  const order = orders.filter((o) => o.kind === 'order' && o.recipients.some((r) => r.membershipId === me)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).at(-1);
  return order ? { text: order.body, thread: threadOfOrder(order, me, tabs) } : null;
}

export interface OrderGroup {
  /** null : les joueurs sans unité. */
  id: string | null;
  name: string | null;
  /** Unités visées en choisissant ce groupe : lui et ses équipes de feu. */
  unitIds: Array<string | null>;
  /** Groupes en dessous (une section et ses groupes) : cochés et décochés avec lui. */
  below: string[];
  count: number;
}

/** Groupes entre lesquels choisir à l'envoi d'un ordre (D123), dans l'ordre de l'arbre ; `recipients` : ceux qui peuvent le recevoir. */
export function orderGroups(
  recipients: ReadonlyArray<{ unitId: string | null }>,
  units: ReadonlyArray<{ id: string; parentId: string | null; kind: string; name: string }>,
): OrderGroup[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  // Une équipe de feu compte dans son groupe.
  const groupOf = (id: string): string => {
    const u = byId.get(id);
    const parent = u?.kind === 'team' && u.parentId ? byId.get(u.parentId) : undefined;
    return parent && parent.kind !== 'section' ? groupOf(parent.id) : id;
  };
  const groups = new Map<string | null, OrderGroup>();
  const add = (id: string | null) => {
    const mine = recipients.filter((r) => (r.unitId && byId.has(r.unitId) ? groupOf(r.unitId) : null) === id);
    if (mine.length > 0) groups.set(id, { id, name: id && byId.get(id)!.name, unitIds: [...new Set(mine.map((r) => r.unitId))], below: [], count: mine.length });
  };
  const walk = (parentId: string | null) => {
    for (const u of units.filter((x) => (x.parentId && byId.has(x.parentId) ? x.parentId : null) === parentId)) {
      if (groupOf(u.id) === u.id) add(u.id);
      walk(u.id);
    }
  };
  walk(null);
  add(null);
  for (const g of groups.values()) if (g.id) g.below = [...groups.keys()].filter((k): k is string => k !== null && k !== g.id && isInSubtree(units, g.id!, k));
  return [...groups.values()];
}

/** Ordres du serveur + ceux donnés dans une discussion et pas encore partis. */
export function mergeOrders(
  server: readonly Order[],
  pending: readonly PendingSend[],
  gameId: string,
  me: { membershipId: string | null; name: string; teamId: string | null; unitId: string | null },
): ShownOrder[] {
  const extra = pending.flatMap((p): ShownOrder[] => {
    if (p.type !== 'order' || p.gameId !== gameId || !('channel' in p.body) || server.some((o) => o.id === p.body.id)) return [];
    const b = p.body as SendChannelOrder;
    return [{
      id: b.id,
      gameId,
      teamId: me.teamId,
      kind: 'order',
      unitId: b.channel === 'unit' ? me.unitId : null,
      unitName: null,
      channel: b.channel,
      senderMembershipId: me.membershipId,
      senderName: me.name,
      body: b.body,
      position: b.position ?? null,
      createdAt: new Date(p.at).toISOString(),
      recipients: b.recipientMembershipId ? [{ membershipId: b.recipientMembershipId, name: '', ackAt: null }] : [],
      pending: true,
    }];
  });
  return extra.length ? [...server, ...extra] : (server as ShownOrder[]);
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

/** Le jeu a repris : un arrêt n'est plus à montrer ni à accuser (D142). */
export function endStops(list: readonly Order[]): Order[] {
  return list.some((o) => o.kind === 'stop') ? list.map((o) => (o.kind === 'stop' ? { ...o, kind: 'stopEnded' } : o)) : (list as Order[]);
}

/** Ordres reçus dont je n'ai pas encore accusé réception. */
export function ordersToAck(list: readonly Order[], me: string | null): Order[] {
  return list.filter((o) => o.kind !== 'stopEnded' && o.recipients.some((r) => r.membershipId === me && !r.ackAt));
}

/** Nœuds de l'arbre auxquels je peux donner un ordre (null = toute l'équipe). Même règle que le serveur. */
export function orderTargets(actor: ChatActor, teamId: string, units: ReadonlyArray<{ id: string; parentId: string | null; teamId: string; name: string }>) {
  const teamUnits = units.filter((u) => u.teamId === teamId);
  const targets: Array<{ unitId: string | null; name: string | null }> = [];
  if (canSendOrder(actor, { teamId, unitId: null }, teamUnits).ok) targets.push({ unitId: null, name: null });
  for (const u of teamUnits) if (canSendOrder(actor, { teamId, unitId: u.id }, teamUnits).ok) targets.push({ unitId: u.id, name: u.name });
  return targets;
}
