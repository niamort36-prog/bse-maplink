import { describe, expect, it } from 'vitest';
import type { LiveMember, LiveSnapshot } from '@bse/shared';
import { applyLiveEvent } from './reducer';

const member = (id: string, extra: Partial<LiveMember> = {}): LiveMember => ({
  membershipId: id,
  nickname: id,
  callsign: null,
  individualRole: 'rifleman',
  level: 5,
  teamId: 't',
  unitId: null,
  status: 'alive',
  online: true,
  position: null,
  ...extra,
});
const snap = (members: LiveMember[]): LiveSnapshot => ({
  gameId: '00000000-0000-4000-8000-000000000001',
  gameStatus: 'running',
  serverTime: '2026-01-01T00:00:00Z',
  aggregationZoom: 15,
  quickMessages: [],
  view: 'omniscient',
  teams: [],
  units: [],
  members,
});
const at = (iso: string) => ({ lon: 2, lat: 47, accuracy: 5, heading: null, recordedAt: iso });

describe('photo temps réel', () => {
  it('ignore les événements avant la première photo', () => {
    expect(applyLiveEvent(null, { type: 'status', membershipId: 'a', status: 'hit' })).toBeNull();
  });
  it('met à jour la position', () => {
    const s = applyLiveEvent(snap([member('a')]), { type: 'position', membershipId: 'a', position: at('2026-01-01T00:00:05Z') });
    expect(s?.members[0]?.position?.recordedAt).toBe('2026-01-01T00:00:05Z');
  });
  it('une position arrivée en retard ne fait pas reculer le membre', () => {
    const s = applyLiveEvent(snap([member('a', { position: at('2026-01-01T00:00:10Z') })]), {
      type: 'position',
      membershipId: 'a',
      position: at('2026-01-01T00:00:05Z'),
    });
    expect(s?.members[0]?.position?.recordedAt).toBe('2026-01-01T00:00:10Z');
  });
  it('ajoute un arrivant puis le retire', () => {
    let s = applyLiveEvent(snap([]), { type: 'upsert', member: member('b') });
    expect(s?.members).toHaveLength(1);
    s = applyLiveEvent(s, { type: 'removed', membershipId: 'b' });
    expect(s?.members).toHaveLength(0);
  });
  it('un changement de profil garde la dernière position connue', () => {
    const s = applyLiveEvent(snap([member('a', { position: at('2026-01-01T00:00:10Z') })]), {
      type: 'upsert',
      member: member('a', { individualRole: 'medic' }),
    });
    expect(s?.members[0]).toMatchObject({ individualRole: 'medic', position: { recordedAt: '2026-01-01T00:00:10Z' } });
  });
  it('efface tout à la fin de la session', () => {
    expect(applyLiveEvent(snap([member('a')]), { type: 'reset' })).toBeNull();
  });
});

describe('ORBAT', () => {
  it('remplace les unités d\'une équipe, sans toucher aux autres', () => {
    const unit = (id: string, teamId: string) => ({ id, teamId, parentId: null, kind: 'squad', name: id, radioFrequency: null, leaderMembershipId: null, symbol: 'infantry', color: null });
    const base = { ...snap([]), units: [unit('a1', 'A'), unit('b1', 'B')] };
    const next = applyLiveEvent(base, { type: 'units', teamId: 'A', units: [unit('a2', 'A')] })!;
    expect(next.units.map((u) => u.id).sort()).toEqual(['a2', 'b1']);
  });
});
