import type { LiveMember, LiveUnit } from '@bse/shared';
import { describe, expect, it } from 'vitest';
import { employment, maneuverUnits } from '../forces';
import { planAction, type Context } from '../actions';
import { DEFAULT_SETTINGS } from '../profile';
import { buildTurns } from '../prompt';
import { buildSummary, Refs } from '../summary';
import { member, ME, NOW, state, uuid } from './helpers';

const unit = (n: number, name: string, extra: Partial<LiveUnit> = {}): LiveUnit => ({ ...state().live!.units[0]!, id: uuid(n), name, leaderMembershipId: null, ...extra });
const camp = (units: LiveUnit[], members: LiveMember[]) => {
  const s = state();
  s.live = { ...s.live!, units, members };
  return s;
};
const man = (n: number, u: number, extra: Partial<LiveMember> = {}) => member(n, { unitId: uuid(u), callsign: `J${n}`, ...extra });
const names = (s: ReturnType<typeof camp>) => maneuverUnits(s).map((u) => u.name);

/** Alpha et ses deux équipes de feu, un groupe medic, une équipe reco. */
const full = () =>
  camp(
    [unit(50, 'Alpha'), unit(51, 'Alpha 1', { kind: 'team', parentId: uuid(50) }), unit(52, 'Alpha 2', { kind: 'team', parentId: uuid(50) }), unit(53, 'Charlie', { symbol: 'medic' }), unit(54, 'Delta', { kind: 'team', symbol: 'recon' }), unit(55, 'Vide')],
    [man(1, 50, { individualRole: 'medic', callsign: 'Doc' }), man(2, 51, { individualRole: 'mg', callsign: 'Loup' }), man(3, 51), man(4, 51), man(5, 52), man(6, 52, { status: 'hit' }), man(7, 53, { individualRole: 'medic' }), man(8, 54, { individualRole: 'recon' }), man(9, 54), man(10, 54), member(90, { membershipId: ME, unitId: uuid(50) })],
  );

describe('forces du commandant', () => {
  it('compte les équipes de feu et non leur groupe en plus, ni le soutien, ni les unités vides', () => {
    expect(names(full())).toEqual(['Alpha 1', 'Alpha 2', 'Delta']);
    expect(names(camp([unit(50, 'Alpha'), unit(53, 'Charlie', { symbol: 'medic', parentId: uuid(50) })], [man(1, 50), man(2, 53)]))).toEqual(['Alpha']);
    expect(names(camp([unit(53, 'Charlie', { symbol: 'medic' })], [man(1, 53)]))).toEqual(['Charlie']);
    expect(names(camp([unit(50, 'Alpha')], [man(1, 50, { status: 'out' })]))).toEqual([]);
  });

  it('dit l\'emploi selon le type, les spécialistes et l\'effectif en jeu', () => {
    const lines = employment(full());
    const of = (name: string) => lines.filter((l) => l.startsWith(`${name} `));
    expect(of('Alpha 1')).toEqual(['Alpha 1 : a de quoi fixer : à choisir pour l\'« appui »']);
    expect(of('Alpha 2')).toEqual(['Alpha 2 : 1 homme en jeu seulement : pas d\'assaut seule']);
    expect(of('Alpha')[0]).toContain('ses équipes Alpha 1 et Alpha 2 se commandent chacune');
    expect(of('Alpha')[1]).toContain('medic reste derrière');
    expect(of('Charlie')[0]).toMatch(/\(MEDIC\).*jamais en première ligne/);
    expect(of('Delta')[0]).toMatch(/\(RECO\).*« observation »/);
    expect(employment(camp([unit(50, 'Alpha')], [man(1, 50), man(2, 50), man(3, 50)]))).toEqual([]);
    // Un spécialiste touché ne compte plus ; une unité entière hors de combat est annoncée.
    expect(employment(camp([unit(50, 'Alpha')], [man(1, 50, { individualRole: 'mg', status: 'hit' }), man(2, 50, { status: 'out' })]))).toEqual(['Alpha : personne en jeu, ne comptez pas dessus']);
  });

  it('résumé : niveau, type, total du groupe avec ses équipes, spécialistes nommés', () => {
    const { text, places } = buildSummary(full(), { source: null, areas: [] }, new Refs(), new Map(), NOW);
    expect(text).toContain('U1 Alpha : groupe, infanterie, sans chef, 6 hommes en tout avec U2, U3 (5 en jeu, 1 touché) ; un ordre à U1 vaut pour tous, en propre : 1 en jeu, spécialistes : medic Doc');
    expect(text).toContain('U2 Alpha 1 (dans U1) : équipe de feu, infanterie, sans chef, 3 en jeu, spécialistes : mitrailleur Loup');
    expect(text).toContain('U4 Charlie : groupe, MEDIC');
    expect(text).toContain('Vide : groupe, infanterie, sans chef, aucun homme');
    expect(text).toContain('Total sans vous : 9 hommes en jeu sur 10. À manœuvrer, avec leurs hommes en jeu : Alpha 1 (3), Alpha 2 (1), Delta (3). Hors de leurs équipes : Alpha (1). Soutien : Charlie (1).');
    expect(places.has('U1')).toBe(true);
  });

  it('refuse un ordre qui nomme une autre unité que celle visée', () => {
    const s = full();
    const refs = new Refs();
    const { places } = buildSummary(s, { source: null, areas: [] }, refs, new Map(), NOW);
    const c = { state: s, limits: { source: null, areas: [] }, refs, places } as unknown as Context;
    const refusal = (u: string, text: string) => {
      const r = planAction({ type: 'order', unit: u, text, place: null }, c);
      return 'refused' in r ? r.refused : null;
    };
    expect(refusal('Alpha 1', 'Allez prendre la position d\'Alpha 1 pour assurer la relève.')).toContain('se relever elle-même');
    expect(refusal('Alpha 1', 'Relevez Alpha 1.')).toContain('se relever elle-même');
    expect(refusal('Alpha 1', 'Relevez Alpha 2.')).toBeNull();
    expect(refusal('U1', 'Alpha 1, tenez ici.')).toContain('il nomme Alpha 1');
    expect(refusal('U1 Alpha 1', 'Tenez ici.')).toContain('il nomme Alpha 1');
    expect(refusal('U2', 'Équipe Alpha 2, tenez ici.')).toContain('il nomme Alpha 2');
    for (const [u, t] of [['Alpha 1', 'Alpha 1, tenez ici.'], ['Alpha 1', 'Alpha, tenez ici.'], ['Alpha', 'Tenez avec Delta.'], ['U4', 'Charlie, tenez ici.']]) expect(refusal(u!, t!), `${u} ${t}`).toBeNull();
  });

  it('une icône changée suffit : l\'IA reçoit le nouvel emploi et le nouveau compte', () => {
    const prompt = (s: ReturnType<typeof camp>) => buildTurns(s, DEFAULT_SETTINGS, '', [], [], { messages: [], directives: ['Vos ordres ?'] }, NOW).map((t) => t.content).join('\n');
    const before = camp([unit(50, 'Alpha'), unit(51, 'Bravo')], [1, 2, 3].flatMap((n) => [man(n, 50), man(n + 10, 51)]));
    expect(prompt(before)).toContain('au plus sur 2,');
    expect(prompt(before)).not.toContain('EMPLOI DE VOS UNITÉS');
    before.live!.units[1] = { ...before.live!.units[1]!, symbol: 'medic' };
    expect(prompt(before)).toContain('au plus sur 1,');
    expect(prompt(before)).toContain('- Bravo (MEDIC) : jamais en première ligne');
  });
});
