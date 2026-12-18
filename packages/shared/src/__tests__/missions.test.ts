import { describe, expect, it } from 'vitest';
import { missionAssignSchema, missionRecipients, missionThread } from '../index.js';

// Équipe A : section S > groupes G1, G2.
const units = [
  { id: 'S', parentId: null },
  { id: 'G1', parentId: 'S' },
  { id: 'G2', parentId: 'S' },
];
const members = [
  { id: 'cdt', teamId: 'A', unitId: null, level: 2 },
  { id: 'cpt', teamId: 'A', unitId: 'S', level: 3 },
  { id: 'a1', teamId: 'A', unitId: 'G1', level: 5 },
  { id: 'a2', teamId: 'A', unitId: 'G2', level: 5 },
  { id: 'r1', teamId: 'B', unitId: null, level: 5 },
];
const to = (target: 'team' | 'command' | 'unit' | 'member', extra: { unitId?: string; membershipId?: string } = {}) =>
  missionRecipients({ target, teamId: 'A', unitId: extra.unitId ?? null, membershipId: extra.membershipId ?? null }, members, units);

describe('missions (D94)', () => {
  it('destinataires : équipe, commandement, unité avec ses sous-unités, un joueur ; jamais l\'adversaire', () => {
    expect(to('team')).toEqual(['cdt', 'cpt', 'a1', 'a2']);
    expect(to('command')).toEqual(['cdt', 'cpt']);
    expect(to('unit', { unitId: 'S' })).toEqual(['cpt', 'a1', 'a2']);
    expect(to('unit', { unitId: 'G1' })).toEqual(['a1']);
    expect(to('member', { membershipId: 'a2' })).toEqual(['a2']);
    expect(to('member', { membershipId: 'r1' })).toEqual([]);
  });
  it('épinglée dans le fil correspondant', () => {
    expect(missionThread({ target: 'command' })).toBe('command');
    expect(missionThread({ target: 'unit' })).toBe('unit');
    expect(missionThread({ target: 'member' })).toBe('team');
  });
  it('une unité ou un joueur doit être choisi selon la cible', () => {
    expect(missionAssignSchema.safeParse({ target: 'unit', teamId: '00000000-0000-4000-8000-000000000001' }).success).toBe(false);
    expect(missionAssignSchema.safeParse({ target: 'team', teamId: '00000000-0000-4000-8000-000000000001' }).success).toBe(true);
  });
});
