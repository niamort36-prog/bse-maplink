import { describe, expect, it } from 'vitest';
import {
  aggregateByUnit,
  distanceMeters,
  isTeleport,
  roleSidc,
  SEND_POLICY,
  shouldSendPosition,
  sidcFor,
  type LiveMember,
  type LiveUnit,
} from '../index.js';

describe('symboles APP-6D (§4.4)', () => {
  it('fabrique un SIDC numérique de 20 chiffres', () => {
    expect(sidcFor({ affiliation: 'friend' })).toBe('10031000001211000000');
    expect(sidcFor({ affiliation: 'friend' })).toHaveLength(20);
  });
  it('code l\'identité ami / hostile', () => {
    expect(roleSidc('medic', 'friend').slice(3, 4)).toBe('3');
    expect(roleSidc('medic', 'hostile').slice(3, 4)).toBe('6');
    expect(roleSidc('medic', 'friend').slice(10, 16)).toBe('161300');
  });
  it('un rôle inconnu retombe sur l\'infanterie', () => {
    expect(roleSidc('cuisinier', 'friend')).toBe(roleSidc('rifleman', 'friend'));
  });
  it('porte l\'échelon d\'un groupe', () => {
    expect(sidcFor({ affiliation: 'friend', echelon: 'squad' }).slice(8, 10)).toBe('12');
  });
});

describe('cadence GPS (§7)', () => {
  const p = SEND_POLICY.normal;
  const at = (s: number, dLat = 0) => ({ lon: 2, lat: 47 + dLat, at: s * 1000 });
  it('envoie la première position', () => expect(shouldSendPosition(null, at(0), p)).toBe(true));
  it('n\'envoie pas plus souvent que l\'intervalle', () => expect(shouldSendPosition(at(0), at(1, 0.001), p)).toBe(false));
  it('n\'envoie pas si l\'on n\'a pas bougé', () => expect(shouldSendPosition(at(0), at(5), p)).toBe(false));
  it('envoie après un vrai déplacement', () => expect(shouldSendPosition(at(0), at(5, 0.0001), p)).toBe(true));
  it('envoie un battement même immobile', () => expect(shouldSendPosition(at(0), at(31), p)).toBe(true));
});

describe('anomalies GPS (§9)', () => {
  it('mesure 1° de latitude ≈ 111 km', () => {
    expect(distanceMeters({ lon: 0, lat: 0 }, { lon: 0, lat: 1 })).toBeCloseTo(111_195, -2);
  });
  it('un sprint n\'est pas une téléportation', () => {
    expect(isTeleport({ lon: 2, lat: 47, at: 0 }, { lon: 2, lat: 47.0005, at: 10_000 })).toBe(false);
  });
  it('10 km en 5 s est une téléportation', () => {
    expect(isTeleport({ lon: 2, lat: 47, at: 0 }, { lon: 2, lat: 47.09, at: 5_000 })).toBe(true);
  });
  it('le bruit GPS proche n\'est jamais une téléportation', () => {
    expect(isTeleport({ lon: 2, lat: 47, at: 0 }, { lon: 2, lat: 47.0008, at: 1_000 })).toBe(false);
  });
});

describe('repli par unité au dézoom (§4.4)', () => {
  const pos = { lon: 2, lat: 47, accuracy: 5, heading: null, recordedAt: '2026-01-01T00:00:00Z' };
  const member = (id: string, level: number, unitId: string | null, positioned = true): LiveMember => ({
    membershipId: `00000000-0000-4000-8000-00000000000${id}`,
    nickname: id,
    callsign: null,
    individualRole: 'rifleman',
    level,
    teamId: '00000000-0000-4000-8000-0000000000aa',
    unitId,
    status: 'alive',
    online: true,
    position: positioned ? pos : null,
  });
  const unit = (id: string, parentId: string | null = null, leader: string | null = null): LiveUnit => ({
    id,
    teamId: '00000000-0000-4000-8000-0000000000aa',
    parentId,
    kind: 'squad',
    name: id,
    radioFrequency: null,
    leaderMembershipId: leader,
  });

  it('place le symbole sur le chef de groupe', () => {
    const { groups } = aggregateByUnit([member('1', 5, 'g1'), member('2', 4, 'g1')], [unit('g1')]);
    expect(groups[0]?.anchor.nickname).toBe('2');
  });
  it('le chef déclaré prime sur le grade', () => {
    const m1 = member('1', 5, 'g1');
    const { groups } = aggregateByUnit([m1, member('2', 4, 'g1')], [unit('g1', null, m1.membershipId)]);
    expect(groups[0]?.anchor.nickname).toBe('1');
  });
  it('sans chef positionné, se place sur le capitaine de la section', () => {
    const { groups } = aggregateByUnit(
      [member('1', 3, 'sec'), member('2', 4, 'g1', false), member('3', 5, 'g1', false)],
      [unit('sec'), unit('g1', 'sec')],
    );
    expect(groups.find((g) => g.unit.id === 'g1')?.anchor.nickname).toBe('1');
  });
  it('un membre sans unité reste individuel', () => {
    const { loose, groups } = aggregateByUnit([member('1', 5, null)], []);
    expect(loose).toHaveLength(1);
    expect(groups).toHaveLength(0);
  });
});
