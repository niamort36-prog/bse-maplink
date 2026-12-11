import { describe, expect, it } from 'vitest';
import { checkInvite, isInSubtree, LEVEL, wouldCreateCycle } from '../index.js';

// Compagnie › section A (groupe A1, A2) ; section B (groupe B1).
const units = [
  { id: 'cie', parentId: null },
  { id: 'secA', parentId: 'cie' },
  { id: 'A1', parentId: 'secA' },
  { id: 'A2', parentId: 'secA' },
  { id: 'secB', parentId: 'cie' },
  { id: 'B1', parentId: 'secB' },
];
const T = 'equipe-bleue';

describe('arbre ORBAT', () => {
  it('une unité est dans sa propre branche', () => {
    expect(isInSubtree(units, 'A1', 'A1')).toBe(true);
  });
  it('un groupe est dans la branche de sa section, pas de la voisine', () => {
    expect(isInSubtree(units, 'secA', 'A2')).toBe(true);
    expect(isInSubtree(units, 'secB', 'A2')).toBe(false);
  });
  it('détecte une boucle avant qu\'elle n\'existe', () => {
    expect(wouldCreateCycle(units, 'secA', 'A1')).toBe(true);
    expect(wouldCreateCycle(units, 'A1', 'secB')).toBe(false);
  });
});

describe('invitations hiérarchiques (§2)', () => {
  it('l\'orga invite à tout grade, y compris un autre orga', () => {
    expect(checkInvite({ kind: 'orga' }, { level: LEVEL.commander, teamId: T, unitId: null }, units)).toEqual({ ok: true });
    expect(checkInvite({ kind: 'orga' }, { level: LEVEL.orga, teamId: null, unitId: null }, units)).toEqual({ ok: true });
  });

  it('un membre ne crée jamais d\'invitation orga', () => {
    const cdt = { kind: 'member' as const, level: LEVEL.commander, teamId: T, unitId: null };
    expect(checkInvite(cdt, { level: LEVEL.orga, teamId: null, unitId: null }, units)).toMatchObject({ reason: 'ORGA_ONLY' });
  });

  it('un joueur doit avoir une équipe', () => {
    expect(checkInvite({ kind: 'orga' }, { level: LEVEL.player, teamId: null, unitId: null }, units)).toMatchObject({ reason: 'TEAM_REQUIRED' });
  });

  it('le commandant invite dans toute sa faction, jamais dans l\'autre', () => {
    const cdt = { kind: 'member' as const, level: LEVEL.commander, teamId: T, unitId: null };
    expect(checkInvite(cdt, { level: LEVEL.player, teamId: T, unitId: 'B1' }, units)).toEqual({ ok: true });
    expect(checkInvite(cdt, { level: LEVEL.player, teamId: 'rouge', unitId: null }, units)).toMatchObject({ reason: 'OTHER_TEAM' });
  });

  it('personne n\'invite à son grade ni au-dessus', () => {
    const cpt = { kind: 'member' as const, level: LEVEL.captain, teamId: T, unitId: 'secA' };
    expect(checkInvite(cpt, { level: LEVEL.captain, teamId: T, unitId: 'secA' }, units)).toMatchObject({ reason: 'LEVEL_TOO_HIGH' });
    expect(checkInvite(cpt, { level: LEVEL.commander, teamId: T, unitId: null }, units)).toMatchObject({ reason: 'LEVEL_TOO_HIGH' });
  });

  it('le capitaine reste dans sa section', () => {
    const cpt = { kind: 'member' as const, level: LEVEL.captain, teamId: T, unitId: 'secA' };
    expect(checkInvite(cpt, { level: LEVEL.squadLeader, teamId: T, unitId: 'A1' }, units)).toEqual({ ok: true });
    expect(checkInvite(cpt, { level: LEVEL.squadLeader, teamId: T, unitId: 'B1' }, units)).toMatchObject({ reason: 'OUT_OF_BRANCH' });
    expect(checkInvite(cpt, { level: LEVEL.player, teamId: T, unitId: null }, units)).toMatchObject({ reason: 'OUT_OF_BRANCH' });
  });

  it('le chef de groupe n\'invite que des joueurs de son groupe', () => {
    const sl = { kind: 'member' as const, level: LEVEL.squadLeader, teamId: T, unitId: 'A1' };
    expect(checkInvite(sl, { level: LEVEL.player, teamId: T, unitId: 'A1' }, units)).toEqual({ ok: true });
    expect(checkInvite(sl, { level: LEVEL.player, teamId: T, unitId: 'A2' }, units)).toMatchObject({ reason: 'OUT_OF_BRANCH' });
  });

  it('un joueur sans unité ni grade n\'invite personne', () => {
    const p = { kind: 'member' as const, level: LEVEL.player, teamId: T, unitId: 'A1' };
    expect(checkInvite(p, { level: LEVEL.player, teamId: T, unitId: 'A1' }, units)).toMatchObject({ reason: 'LEVEL_TOO_HIGH' });
  });
});
