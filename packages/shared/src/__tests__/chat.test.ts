import { describe, expect, it } from 'vitest';
import { canReadMessage, canSendMessage, canSendOrder, channelOrderRecipients, sendMessageSchema, type ChatActor, type MessageFacts } from '../index.js';

// Équipe A : section S > groupes G1, G2.
const units = [
  { id: 'S', parentId: null },
  { id: 'G1', parentId: 'S' },
  { id: 'G2', parentId: 'S' },
];
const m = (membershipId: string, level: number, unitId: string | null, teamId = 'A'): ChatActor => ({ kind: 'member', membershipId, teamId, unitId, level });
const msg = (over: Partial<MessageFacts>): MessageFacts => ({ channel: 'team', teamId: 'A', unitId: null, recipientMembershipId: null, senderMembershipId: 'x', ...over });

describe('lecture des canaux (§4.8)', () => {
  it('équipe : jamais l\'adversaire', () => {
    expect(canReadMessage(m('a', 5, 'G1'), msg({}), units)).toBe(true);
    expect(canReadMessage(m('r', 5, null, 'B'), msg({}), units)).toBe(false);
  });
  it('escouade : son groupe, pas le voisin ; un message de section descend aux groupes', () => {
    expect(canReadMessage(m('a', 5, 'G1'), msg({ channel: 'unit', unitId: 'G1' }), units)).toBe(true);
    expect(canReadMessage(m('b', 5, 'G2'), msg({ channel: 'unit', unitId: 'G1' }), units)).toBe(false);
    expect(canReadMessage(m('b', 5, 'G2'), msg({ channel: 'unit', unitId: 'S' }), units)).toBe(true);
  });
  it('commandement : commandant et capitaines seulement', () => {
    expect(canReadMessage(m('cpt', 3, 'S'), msg({ channel: 'command' }), units)).toBe(true);
    expect(canReadMessage(m('sl', 4, 'G1'), msg({ channel: 'command' }), units)).toBe(false);
  });
  it('orga : le fil de son équipe et les annonces générales', () => {
    expect(canReadMessage(m('a', 5, 'G1'), msg({ channel: 'orga' }), units)).toBe(true);
    expect(canReadMessage(m('a', 5, 'G1'), msg({ channel: 'orga', teamId: null }), units)).toBe(true);
    expect(canReadMessage(m('r', 5, null, 'B'), msg({ channel: 'orga' }), units)).toBe(false);
  });
  it('message privé : l\'émetteur et le destinataire', () => {
    const dm = msg({ channel: 'dm', recipientMembershipId: 'b', senderMembershipId: 'a' });
    expect(canReadMessage(m('a', 5, 'G1'), dm, units)).toBe(true);
    expect(canReadMessage(m('b', 5, 'G2'), dm, units)).toBe(true);
    expect(canReadMessage(m('c', 5, 'G1'), dm, units)).toBe(false);
  });
  it('Marshall : le canal orga et le staff, rien des équipes (D93)', () => {
    const marshal: ChatActor = { kind: 'member', membershipId: 'ref', teamId: null, unitId: null, level: 5, marshal: true };
    expect(canReadMessage(marshal, msg({ channel: 'orga' }), units)).toBe(true);
    expect(canReadMessage(marshal, msg({ channel: 'staff', teamId: null }), units)).toBe(true);
    expect(canReadMessage(marshal, msg({}), units)).toBe(false);
    expect(canReadMessage(marshal, msg({ channel: 'command' }), units)).toBe(false);
    expect(canSendMessage(marshal, 'staff')).toEqual({ ok: true });
    expect(canSendMessage(marshal, 'orga')).toEqual({ ok: true });
    expect(canSendMessage(marshal, 'team').ok).toBe(false);
  });
  it('staff : jamais un joueur', () => {
    expect(canReadMessage(m('cpt', 2, 'S'), msg({ channel: 'staff', teamId: null }), units)).toBe(false);
    expect(canSendMessage(m('cpt', 2, 'S'), 'staff')).toEqual({ ok: false, reason: 'STAFF_ONLY' });
    expect(canSendMessage({ kind: 'orga' }, 'staff')).toEqual({ ok: true });
  });
  it('l\'orga lit tout', () => {
    expect(canReadMessage({ kind: 'orga' }, msg({ channel: 'dm', recipientMembershipId: 'b' }), units)).toBe(true);
  });
});

describe('écriture', () => {
  it('un joueur sans escouade n\'écrit pas au canal escouade', () => {
    expect(canSendMessage(m('a', 5, null), 'unit')).toEqual({ ok: false, reason: 'NO_UNIT' });
  });
  it('un chef de groupe n\'écrit pas au commandement', () => {
    expect(canSendMessage(m('sl', 4, 'G1'), 'command').ok).toBe(false);
  });
  it('l\'orga n\'écrit que dans le canal orga', () => {
    expect(canSendMessage({ kind: 'orga' }, 'orga').ok).toBe(true);
    expect(canSendMessage({ kind: 'orga' }, 'team').ok).toBe(false);
  });
  it('message privé : destinataire obligatoire', () => {
    expect(sendMessageSchema.safeParse({ id: '00000000-0000-4000-8000-000000000001', channel: 'dm', body: 'yo' }).success).toBe(false);
  });
});

describe('ordres dans une discussion (D122)', () => {
  const at = (membershipId: string, level: number, unitId: string | null, teamId = 'A') => ({ membershipId, level, unitId, teamId });
  const all = [at('cdt', 2, null), at('cpt', 3, 'S'), at('sl', 4, 'G1'), at('a', 5, 'G1'), at('b', 5, 'G2'), at('r', 5, null, 'B')];
  const to = (actor: ChatActor, channel: 'team' | 'unit' | 'command' | 'dm', peer: string | null = null) => channelOrderRecipients(actor, channel, peer, all, units);
  it('les subordonnés qui lisent le fil, jamais un supérieur ni l\'adversaire', () => {
    expect(to(m('cpt', 3, 'S'), 'team')).toEqual(['sl', 'a', 'b']);
    expect(to(m('sl', 4, 'G1'), 'unit')).toEqual(['a']);
    expect(to(m('cdt', 2, null), 'command')).toEqual(['cpt']);
    expect(to(m('cpt', 3, 'S'), 'command')).toEqual([]);
  });
  it('en équipe : sa branche seulement, tout le monde pour le commandant (D123)', () => {
    expect(to(m('sl', 4, 'G1'), 'team')).toEqual(['a']);
    expect(to(m('cpt', 3, null), 'team')).toEqual([]);
    expect(to(m('cdt', 2, null), 'team')).toEqual(['cpt', 'sl', 'a', 'b']);
  });
  it('unités choisies à l\'envoi : elles seules, jamais hors de sa branche (D123)', () => {
    const pick = (actor: ChatActor, unitIds: Array<string | null>) => channelOrderRecipients(actor, 'team', null, all, units, unitIds);
    expect(pick(m('cdt', 2, null), ['G2'])).toEqual(['b']);
    expect(pick(m('cdt', 2, null), ['S'])).toEqual(['cpt']);
    expect(pick(m('sl', 4, 'G1'), ['G2', null])).toEqual([]);
  });
  it('en privé : à un subordonné de son équipe seulement ; un joueur n\'ordonne jamais', () => {
    expect(to(m('cdt', 2, null), 'dm', 'sl')).toEqual(['sl']);
    expect(to(m('sl', 4, 'G1'), 'dm', 'cpt')).toEqual([]);
    expect(to(m('cdt', 2, null), 'dm', 'r')).toEqual([]);
    expect(to(m('a', 5, 'G1'), 'unit')).toEqual([]);
  });
});

describe('ordres (§4.9)', () => {
  it('le commandant ordonne à toute son équipe', () => {
    expect(canSendOrder(m('cdt', 2, null), { teamId: 'A', unitId: null }, units).ok).toBe(true);
  });
  it('le capitaine ordonne à sa section et ses groupes, pas à toute l\'équipe', () => {
    expect(canSendOrder(m('cpt', 3, 'S'), { teamId: 'A', unitId: 'G2' }, units).ok).toBe(true);
    expect(canSendOrder(m('cpt', 3, 'S'), { teamId: 'A', unitId: null }, units).ok).toBe(false);
  });
  it('le chef de groupe ne commande pas le groupe voisin', () => {
    expect(canSendOrder(m('sl', 4, 'G1'), { teamId: 'A', unitId: 'G2' }, units).ok).toBe(false);
  });
  it('un joueur ne donne pas d\'ordre ; personne ne commande l\'adversaire', () => {
    expect(canSendOrder(m('a', 5, 'G1'), { teamId: 'A', unitId: 'G1' }, units)).toEqual({ ok: false, reason: 'RANK' });
    expect(canSendOrder(m('cdt', 2, null), { teamId: 'B', unitId: null }, units)).toEqual({ ok: false, reason: 'OTHER_TEAM' });
  });
});
