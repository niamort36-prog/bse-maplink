import { describe, expect, it } from 'vitest';
import type { Message, Order } from '@bse/shared';
import { applyAck, applyRead, endStops, isUnread, mergeMessages, mergeOrders, orderGroups, orderTargets, ordersToAck, threadOf, threadOfOrder } from './model';

const msg = (over: Partial<Message>): Message => ({
  id: 'm1', gameId: 'g', channel: 'team', teamId: 'A', unitId: null, recipientMembershipId: null,
  senderMembershipId: 'x', senderName: 'X', body: 'RAS', position: null, createdAt: '2026-01-01T10:00:00Z', readBy: [], ...over,
});
const me = { membershipId: 'me', name: 'Moi', teamId: 'A', unitId: 'G1' };

describe('fils de discussion', () => {
  it('un message privé se range sous l\'autre personne, dans les deux sens', () => {
    expect(threadOf(msg({ channel: 'dm', senderMembershipId: 'x', recipientMembershipId: 'me' }), 'me')).toBe('dm:x');
    expect(threadOf(msg({ channel: 'dm', senderMembershipId: 'me', recipientMembershipId: 'x' }), 'me')).toBe('dm:x');
  });
  it('mes propres messages ne sont jamais « non lus »', () => {
    expect(isUnread(msg({ senderMembershipId: 'me' }), 'me')).toBe(false);
    expect(isUnread(msg({}), 'me')).toBe(true);
    expect(isUnread(applyRead([msg({})], { messageId: 'm1', membershipId: 'me' })[0]!, 'me')).toBe(false);
  });
});

describe('file hors ligne', () => {
  it('un envoi en attente s\'affiche tout de suite, puis cède la place à la version serveur', () => {
    const pending = [{ type: 'message' as const, gameId: 'g', at: Date.parse('2026-01-01T10:05:00Z'), body: { id: 'p1', channel: 'unit' as const, body: 'Contact' } }];
    const shown = mergeMessages([msg({})], pending, 'g', me);
    expect(shown.map((m) => [m.id, m.pending ?? false])).toEqual([['m1', false], ['p1', true]]);
    expect(shown[1]!.unitId).toBe('G1');
    expect(mergeMessages([msg({}), msg({ id: 'p1' })], pending, 'g', me).filter((m) => m.pending)).toEqual([]);
  });
});

describe('ordres', () => {
  const order: Order = {
    kind: 'order',
    id: 'o', gameId: 'g', teamId: 'A', unitId: null, unitName: null, channel: null, senderMembershipId: 'cdt', senderName: 'Cdt',
    body: 'Go', position: null, createdAt: '2026-01-01T10:00:00Z', recipients: [{ membershipId: 'me', name: 'Moi', ackAt: null }],
  };
  it('accusé de réception', () => {
    expect(ordersToAck([order], 'me')).toHaveLength(1);
    expect(ordersToAck(applyAck([order], { orderId: 'o', membershipId: 'me', ackAt: 'now' }), 'me')).toHaveLength(0);
  });
  it('arrêt de jeu : à accuser jusqu\'à la reprise (D142)', () => {
    const stop: Order = { ...order, kind: 'stop', teamId: null, senderMembershipId: null };
    expect(ordersToAck([stop], 'me')).toHaveLength(1);
    expect(ordersToAck(endStops([order, stop]), 'me')).toEqual([order]);
    expect(threadOfOrder(stop, 'me', ['team', 'orga'])).toBe('orga');
  });
  it('chaque ordre se range dans sa discussion (D122)', () => {
    const tabs = ['team', 'unit', 'orga', 'dm'];
    expect(threadOfOrder({ ...order, channel: 'unit' }, 'me', tabs)).toBe('unit');
    expect(threadOfOrder({ ...order, channel: 'command' }, 'me', tabs)).toBe('team');
    expect(threadOfOrder({ ...order, channel: 'dm' }, 'me', tabs)).toBe('dm:cdt');
    expect(threadOfOrder({ ...order, channel: 'dm' }, 'cdt', tabs)).toBe('dm:me');
    expect(threadOfOrder({ ...order, unitId: 'G1' }, 'me', tabs)).toBe('unit');
    expect(threadOfOrder({ ...order, senderMembershipId: null }, 'me', tabs)).toBe('orga');
  });
  it('un ordre pas encore parti s\'affiche dans sa discussion, puis cède la place à la version serveur', () => {
    const pending = [{ type: 'order' as const, gameId: 'g', at: 0, body: { id: 'p', channel: 'dm' as const, recipientMembershipId: 'x', body: 'Go' } }];
    const [p] = mergeOrders([], pending, 'g', me);
    expect([p!.pending, threadOfOrder(p!, 'me', [])]).toEqual([true, 'dm:x']);
    expect(mergeOrders([{ ...order, id: 'p' }], pending, 'g', me)).toHaveLength(1);
  });
  it('groupes au choix pour un ordre : équipes de feu dans leur groupe, section avec ses groupes (D123)', () => {
    const units = [
      { id: 'G2', parentId: 'S', kind: 'squad', name: 'Bravo' },
      { id: 'S', parentId: null, kind: 'section', name: 'Section' },
      { id: 'G1', parentId: 'S', kind: 'squad', name: 'Alpha' },
      { id: 'F1', parentId: 'G1', kind: 'team', name: 'Feu 1' },
      { id: 'G3', parentId: 'S', kind: 'squad', name: 'Vide' },
    ];
    const to = (...ids: Array<string | null>) => orderGroups(ids.map((unitId) => ({ unitId })), units);
    expect(to('G1', 'F1', 'F1', 'G2', 'S', null)).toEqual([
      { id: 'S', name: 'Section', unitIds: ['S'], below: ['G2', 'G1'], count: 1 },
      { id: 'G2', name: 'Bravo', unitIds: ['G2'], below: [], count: 1 },
      { id: 'G1', name: 'Alpha', unitIds: ['G1', 'F1'], below: [], count: 3 },
      { id: null, name: null, unitIds: [null], below: [], count: 1 },
    ]);
    expect(to('G1', 'F1')).toHaveLength(1);
    expect(to()).toEqual([]);
  });
  it('un chef de groupe ne peut viser que son groupe', () => {
    const units = [
      { id: 'S', parentId: null, teamId: 'A', name: 'Section' },
      { id: 'G1', parentId: 'S', teamId: 'A', name: 'Alpha' },
      { id: 'G2', parentId: 'S', teamId: 'A', name: 'Bravo' },
    ];
    expect(orderTargets({ kind: 'member', membershipId: 'sl', teamId: 'A', unitId: 'G1', level: 4 }, 'A', units).map((t) => t.unitId)).toEqual(['G1']);
    expect(orderTargets({ kind: 'member', membershipId: 'c', teamId: 'A', unitId: null, level: 2 }, 'A', units)).toHaveLength(4);
  });
});
