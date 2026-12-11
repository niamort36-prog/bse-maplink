import { describe, expect, it } from 'vitest';
import { buildTree, canDrop, isDraggable, type OrbatMemberView, type OrbatUnitView } from './tree';

const u = (id: string, parentId: string | null, over: Partial<OrbatUnitView> = {}): OrbatUnitView => ({
  id, teamId: 'A', parentId, kind: 'squad', name: id, radioFrequency: null, leaderMembershipId: null, symbol: 'infantry', color: null, ...over,
});
const m = (membershipId: string, level: number, unitId: string | null, teamId = 'A'): OrbatMemberView => ({ membershipId, name: membershipId, level, teamId, unitId, individualRole: 'rifleman' });

const units = [u('S', null, { kind: 'section' }), u('G1', 'S', { leaderMembershipId: 'sl' }), u('G2', 'S'), u('R', null, { teamId: 'B' })];
const members = [m('a', 5, 'G1'), m('sl', 4, 'G1'), m('b', 5, 'G2'), m('cpt', 3, 'S'), m('cdt', 2, null), m('new', 5, null), m('r', 5, 'R', 'B')];
const cpt = { kind: 'member' as const, teamId: 'A', unitId: 'S', level: 3 };
const sl = { kind: 'member' as const, teamId: 'A', unitId: 'G1', level: 4 };

describe('arbre', () => {
  it('range unités, sous-unités, chef en tête, et les sans-unité à part', () => {
    const { roots, loose } = buildTree(units, members, 'A');
    expect(roots.map((n) => n.unit.id)).toEqual(['S']);
    expect(roots[0]!.children.map((n) => n.unit.id)).toEqual(['G1', 'G2']);
    expect(roots[0]!.children[0]!.members.map((x) => x.membershipId)).toEqual(['sl', 'a']);
    expect(loose.map((x) => x.membershipId)).toEqual(['cdt', 'new']);
  });
});

describe('glisser-déposer', () => {
  it('le capitaine fait passer un joueur de G1 à G2, pas au sommet', () => {
    expect(canDrop(cpt, units, members, { type: 'member', id: 'a' }, 'G2')).toBe(true);
    expect(canDrop(cpt, units, members, { type: 'member', id: 'a' }, null)).toBe(false);
  });
  it('lâcher au même endroit ne fait rien', () => {
    expect(canDrop(cpt, units, members, { type: 'member', id: 'a' }, 'G1')).toBe(false);
  });
  it('pas de boucle : une section ne va pas sous son propre groupe', () => {
    expect(canDrop({ kind: 'orga' }, units, members, { type: 'unit', id: 'S' }, 'G1')).toBe(false);
  });
  it('ni le chef de groupe ses hommes, ni le capitaine sa propre section', () => {
    expect(isDraggable(sl, units, members, { type: 'member', id: 'a' }, 'A')).toBe(false);
    expect(isDraggable(cpt, units, members, { type: 'unit', id: 'S' }, 'A')).toBe(false);
  });
});
