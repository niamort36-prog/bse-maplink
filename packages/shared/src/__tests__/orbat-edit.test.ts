import { describe, expect, it } from 'vitest';
import { canCreateUnit, canManageUnit, canPlaceMember, canRestructureUnit, leaderLevelFor, unitPatchSchema, type OrbatActor } from '../index.js';

// Équipe A : section S > groupes G1, G2. Équipe B : groupe R.
const units = [
  { id: 'S', parentId: null, teamId: 'A' },
  { id: 'G1', parentId: 'S', teamId: 'A' },
  { id: 'G2', parentId: 'S', teamId: 'A' },
  { id: 'R', parentId: null, teamId: 'B' },
];
const cdt: OrbatActor = { kind: 'member', teamId: 'A', unitId: null, level: 2 };
const cpt: OrbatActor = { kind: 'member', teamId: 'A', unitId: 'S', level: 3 };
const sl: OrbatActor = { kind: 'member', teamId: 'A', unitId: 'G1', level: 4 };
const pl: OrbatActor = { kind: 'member', teamId: 'A', unitId: 'G1', level: 5 };

describe('gestion des unités (§4.9)', () => {
  it('le commandant gère toute son équipe, jamais l\'adversaire', () => {
    expect(['S', 'G1', 'G2'].every((u) => canManageUnit(cdt, units, u))).toBe(true);
    expect(canManageUnit(cdt, units, 'R')).toBe(false);
  });
  it('le capitaine gère sa section et ses groupes ; le chef de groupe son groupe ; le joueur rien', () => {
    expect(canManageUnit(cpt, units, 'G2')).toBe(true);
    expect(canManageUnit(sl, units, 'G1')).toBe(true);
    expect(canManageUnit(sl, units, 'G2')).toBe(false);
    expect(canManageUnit(pl, units, 'G1')).toBe(false);
  });
  it('créer au sommet : commandant seulement ; sous sa section : le capitaine', () => {
    expect(canCreateUnit(cdt, units, 'A', null)).toBe(true);
    expect(canCreateUnit(cpt, units, 'A', null)).toBe(false);
    expect(canCreateUnit(cpt, units, 'A', 'S')).toBe(true);
  });
  it('on ne déplace ni ne supprime sa propre unité', () => {
    expect(canRestructureUnit(cpt, units, 'S')).toBe(false);
    expect(canRestructureUnit(cpt, units, 'G1')).toBe(true);
  });
});

describe('placement des joueurs', () => {
  const player = { teamId: 'A', unitId: 'G1', level: 5 };
  it('le capitaine fait passer un joueur d\'un groupe à l\'autre', () => {
    expect(canPlaceMember(cpt, units, player, 'G2')).toBe(true);
  });
  it('le chef de groupe ne donne pas ses hommes au voisin', () => {
    expect(canPlaceMember(sl, units, player, 'G2')).toBe(false);
  });
  it('personne ne déplace un supérieur ni un égal', () => {
    expect(canPlaceMember(cpt, units, { teamId: 'A', unitId: null, level: 2 }, 'G1')).toBe(false);
    expect(canPlaceMember(sl, units, { teamId: 'A', unitId: 'G1', level: 4 }, 'G1')).toBe(false);
  });
  it('un joueur sans unité : le capitaine peut le prendre, pas le chef de groupe', () => {
    const loose = { teamId: 'A', unitId: null, level: 5 };
    expect(canPlaceMember(cpt, units, loose, 'G1')).toBe(true);
    expect(canPlaceMember(sl, units, loose, 'G1')).toBe(false);
    expect(canPlaceMember(cpt, units, player, null)).toBe(false);
    expect(canPlaceMember(cdt, units, player, null)).toBe(true);
  });
});

describe('détails', () => {
  it('chef de section = capitaine, chef de groupe = chef de groupe', () => {
    expect(leaderLevelFor('section')).toBe(3);
    expect(leaderLevelFor('squad')).toBe(4);
  });
  it('couleur au format #RRGGBB, symbole du catalogue', () => {
    expect(unitPatchSchema.safeParse({ color: 'red' }).success).toBe(false);
    expect(unitPatchSchema.safeParse({ symbol: 'tank' }).success).toBe(false);
    expect(unitPatchSchema.safeParse({ color: '#3366FF', symbol: 'recon', radioFrequency: '446.006' }).success).toBe(true);
  });
});
