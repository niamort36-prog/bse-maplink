import type { LiveMember, LiveUnit, Message, Order } from '@bse/shared';
import { describe, expect, it } from 'vitest';
import { planAction, type Context } from '../actions';
import { maneuverUnits, menOf } from '../forces';
import { DEFAULT_SETTINGS } from '../profile';
import { buildTurns } from '../prompt';
import type { CampState } from '../protocol';
import { HOLD_MS, isShared, orderProblem, ownerOf, sharing } from '../sharing';
import { buildSummary, Refs } from '../summary';
import { ago, member, ME, message, NOW, order, state, uuid } from './helpers';

const VEGA = uuid(191);
const unit = (n: number, name: string, extra: Partial<LiveUnit> = {}): LiveUnit => ({ ...state().live!.units[0]!, id: uuid(n), name, leaderMembershipId: null, ...extra });
const vega = (unitId: string | null): LiveMember => member(91, { membershipId: VEGA, callsign: 'Vega', level: 2, unitId });
const me = (unitId: string | null): LiveMember => member(90, { membershipId: ME, callsign: 'Faucon', level: 2, unitId });
const men = (u: number) => [1, 2, 3].map((i) => member(u * 10 + i, { unitId: uuid(u) }));

/** Deux sections, chacune avec un groupe ; `mine` et `his` : où sont placés les commandants. */
const camp = (mine: number | null, his: number | null, extra: Partial<CampState> = {}): CampState => {
  const s = state(extra);
  const units = [unit(50, 'Section 1', { kind: 'section' }), unit(51, 'Alpha', { parentId: uuid(50) }), unit(60, 'Section 2', { kind: 'section' }), unit(61, 'Bravo', { parentId: uuid(60) }), unit(70, 'Charlie')];
  s.live = { ...s.live!, units, members: [...men(51), ...men(61), ...men(70), me(mine ? uuid(mine) : null), vega(his ? uuid(his) : null)] };
  return s;
};
const wrote = (body: string, min = 1, extra: Partial<Message> = {}): Message => ({ ...message(1, body), senderMembershipId: VEGA, senderName: 'Vega', createdAt: ago(min), ...extra });
const ordered = (extra: Partial<Order> = {}): Order => ({ ...order(1, 'order'), senderMembershipId: VEGA, senderName: 'Vega', body: 'Tenez le pont', unitId: uuid(61), recipients: [{ membershipId: uuid(100 + 611), name: 'J', ackAt: null }], ...extra });
const kinds = (s: CampState) => [51, 61, 70].map((n) => ownerOf(s, uuid(n)).kind);

describe('commandement partagé', () => {
  it('suit l\'ORBAT : chacun sa branche, le reste à personne, ou tout en commun s\'il n\'est pas séparé', () => {
    expect(kinds(camp(50, 60))).toEqual(['mine', 'peer', 'none']);
    expect(kinds(camp(null, 60))).toEqual(['shared', 'peer', 'shared']);
    expect(kinds(camp(null, null))).toEqual(['shared', 'shared', 'shared']);
    // Les deux dans la même unité : en commun, sauf si l'un en est le chef.
    const both = camp(50, 50);
    expect(kinds(both)[0]).toBe('shared');
    both.live!.units[0]!.leaderMembershipId = VEGA;
    expect(kinds(both)[0]).toBe('peer');
    // Seule dans sa propre unité, sans hommes : cela ne lui retire pas les autres.
    const alone = camp(null, null);
    alone.live!.units.push(unit(80, 'PC IA'));
    alone.live!.members.find((m) => m.membershipId === ME)!.unitId = uuid(80);
    expect(kinds(alone)).toEqual(['shared', 'shared', 'shared']);
    // Aucun autre commandant : tout est à elle, où qu'elle soit placée.
    const solo = camp(50, null);
    solo.live!.members = solo.live!.members.filter((m) => m.membershipId !== VEGA);
    expect(kinds(solo)).toEqual(['mine', 'mine', 'mine']);
  });

  it('refuse un ordre à l\'unité de l\'autre, à toute l\'équipe, ou par simple message', () => {
    const s = camp(50, 60);
    const refs = new Refs();
    const { places, text } = buildSummary(s, { source: null, areas: [] }, refs, new Map(), NOW);
    const c = { state: s, limits: { source: null, areas: [] }, refs, places, now: NOW } as unknown as Context;
    const refusal = (a: Parameters<typeof planAction>[0]) => {
      const r = planAction(a, c);
      return 'refused' in r ? r.refused : null;
    };
    const to = (u: string) => refusal({ type: 'order', unit: u, text: 'Tenez ici.', place: null });
    expect(to('Alpha')).toBeNull();
    expect(to('Section 1')).toBeNull();
    expect(to('Bravo')).toContain('sous les ordres de Vega');
    expect(to('Charlie')).toContain('pas dans votre partie de l\'ORBAT');
    expect(to('all')).toContain('chacune de vos unités');
    expect(refusal({ type: 'say', channel: 'team', to: null, text: 'Bravo, avancez vers le pont.' })).toContain('sous les ordres de Vega');
    expect(refusal({ type: 'say', channel: 'command', to: null, text: 'Vega, pouvez-vous envoyer Bravo au pont ? Appuyez Alpha.' })).toBeNull();
    expect(refusal({ type: 'say', channel: 'team', to: null, text: 'Bravo tient le pont.' })).toBeNull();
    expect(text).toContain('Bravo (dans U3) : groupe, infanterie, sans chef, sous les ordres de Vega');
    expect(text).toContain('Autre commandant de l\'équipe : Vega');
    // Vega n'est pas un homme de la section, et ses unités ne comptent pas dans la manœuvre.
    expect(menOf(s, uuid(60))).toHaveLength(3);
    expect(maneuverUnits(s, NOW).map((u) => u.name)).toEqual(['Alpha']);
  });

  it('ne revient pas sur un ordre de l\'autre, donné dans MapLink ou dans le chat, tant qu\'il tient', () => {
    const bravo = (extra: Partial<CampState>, opts = {}) => orderProblem(camp(null, null, extra), uuid(61), NOW, opts);
    expect(bravo({})).toBeNull();
    expect(bravo({ orders: [ordered()] })).toContain('Vega a déjà donné un ordre à Bravo');
    expect(orderProblem(camp(null, null, { orders: [ordered()] }), uuid(51), NOW)).toBeNull();
    expect(orderProblem(camp(null, null, { orders: [ordered()] }), uuid(60), NOW)).toContain('déjà donné');
    expect(bravo({ orders: [ordered({ createdAt: ago(HOLD_MS / 60_000 + 1) })] })).toBeNull();
    expect(bravo({ messages: [wrote('Bravo, tenez le pont.')] })).toContain('déjà donné');
    expect(bravo({ messages: [wrote('À tous, repliez-vous !')] })).toContain('déjà donné');
    expect(bravo({ messages: [wrote('Bravo est au pont ?')] })).toBeNull();
    // Il rend l'unité à l'IA, ou la garde.
    const held = wrote('Bravo, tenez le pont.', 5);
    expect(bravo({ messages: [held, wrote('Faucon, prenez Bravo avec vous.')] })).toBeNull();
    expect(bravo({ messages: [held, wrote('Faucon, laissez Bravo tranquille.')] })).toContain('déjà donné');
    // L'orga tranche.
    expect(bravo({ messages: [held] }, { asked: ['Envoyez Bravo au hameau'] })).toBeNull();
    expect(bravo({ messages: [held] }, { asked: ['Ne touchez pas à Bravo'] })).toContain('déjà donné');
    expect(bravo({ messages: [held] }, { since: NOW - 60_000 })).toBeNull();
    // Un simple joueur ne bloque rien.
    expect(bravo({ messages: [{ ...held, senderMembershipId: uuid(101) }] })).toBeNull();
    // ORBAT séparé : son « à tous » ne fige pas les groupes de l'IA, un ordre qui les nomme si.
    expect(orderProblem(camp(50, 60, { messages: [wrote('À tous, repliez-vous !')] }), uuid(51), NOW)).toBeNull();
    expect(orderProblem(camp(50, 60, { messages: [wrote('Alpha, repliez-vous !')] }), uuid(51), NOW)).toContain('déjà donné');
  });

  it('« Alpha 1 » ne fige ni Alpha 2, ni un ordre du reste du groupe', () => {
    const s = camp(null, null, { messages: [wrote('Alpha 1, tenez la lisière. Merci.')] });
    s.live!.units.push(unit(52, 'Alpha 1', { parentId: uuid(51) }), unit(53, 'Alpha 2', { parentId: uuid(51) }));
    s.live!.members.push(...men(52), ...men(53));
    expect(orderProblem(s, uuid(52), NOW)).toContain('déjà donné');
    expect(orderProblem(s, uuid(53), NOW)).toBeNull();
    // Un ordre à tout le groupe toucherait Alpha 1.
    expect(orderProblem(s, uuid(51), NOW)).toContain('à Alpha 1');
    s.messages = [wrote('Alpha, tenez la lisière.')];
    expect(orderProblem(s, uuid(53), NOW)).toContain('déjà donné');
    const c = { state: s, limits: { source: null, areas: [] }, refs: new Refs(), places: new Map(), now: NOW } as unknown as Context;
    s.messages = [wrote('Alpha 1, tenez la lisière.')];
    const say = (text: string) => 'refused' in planAction({ type: 'say', channel: 'team', to: null, text }, c);
    expect([say('Alpha 2, avancez.'), say('Alpha 1, avancez.'), say('Alpha, avancez.')]).toEqual([false, true, true]);
  });

  it('dit à l\'IA qui commande quoi, et rien si elle est seule', () => {
    const prompt = (s: CampState) => buildTurns(s, DEFAULT_SETTINGS, '', [], [], { messages: [], directives: ['Vos ordres ?'] }, NOW)[1]!.content;
    const text = prompt(camp(50, 60));
    expect(text).toContain('DEUX COMMANDANTS');
    expect(text).toContain('À vous seul : Section 1, Alpha.');
    expect(text).toContain('À Vega seulement, pas à vous : Section 2, Bravo.');
    expect(sharing(camp(null, null, { orders: [ordered()] }), NOW, []).join('\n')).toContain('Bravo suit déjà un ordre de Vega : « Tenez le pont »');
    const who = (s: CampState, q: string) => buildTurns(s, DEFAULT_SETTINGS, '', [], [], { messages: [], directives: [q] }, NOW)[1]!.content;
    expect(who(camp(50, 60), 'Qui commande Bravo ?')).toContain('- Bravo est sous les ordres de Vega');
    expect(who(camp(50, 60), 'Qui commande Alpha ?')).toContain('- Alpha est sous vos ordres, à vous seul');
    const worn = camp(50, 60);
    worn.fatigue = Object.fromEntries(men(61).map((m) => [m.membershipId, 80]));
    expect(prompt(worn)).toContain('Bravo suit Vega et fatigue (80 %) : signalez-le-lui');
    expect(prompt(state())).not.toContain('DEUX COMMANDANTS');
    expect(isShared(camp(null, null), uuid(51))).toBe(true);
    expect(isShared(camp(50, 60), uuid(51))).toBe(false);
    expect(isShared(state(), uuid(50))).toBe(false);
  });
});
