import { describe, expect, it } from 'vitest';
import { gameReport, unitReports, heatPoints, trackDistance, type TrackPoint } from '../index.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const BLUE = '33333333-3333-4333-8333-333333333333';
const RED = '44444444-4444-4444-8444-444444444444';
const member = (membershipId: string, teamId: string) => ({ membershipId, teamId, nickname: membershipId, callsign: null, individualRole: 'rifleman', level: 5, unitId: null, removedAt: null }) as never;
const ev = (type: string, payload: object, at = '2026-01-01T00:10:00Z') => ({ id: crypto.randomUUID(), type, payload, occurredAt: at, isKeyEvent: true, visibleToTeamIds: null });

describe('bilan de fin de partie (D85)', () => {
  it('distance : les trous et les sauts de GPS ne comptent pas', () => {
    // ~111 m vers le nord en 60 s, puis un trou de 5 min, puis un saut de 1 km en 10 s.
    const t: TrackPoint[] = [[0, 2, 48, null], [60_000, 2, 48.001, null], [360_000, 2, 48.002, null], [370_000, 2, 48.011, null]];
    expect(Math.round(trackDistance(t))).toBe(111);
  });

  it('objectifs, perks, touches et MVP', () => {
    const tracks = new Map<string, TrackPoint[]>([[A, [[0, 2, 48, null], [60_000, 2, 48.001, null]]], [B, [[0, 2, 48, null], [60_000, 2, 48.0001, null]]]]);
    const r = gameReport({
      from: '2026-01-01T00:00:00Z',
      to: '2026-01-01T01:00:00Z',
      members: [member(A, BLUE), member(B, RED)],
      events: [
        ev('flag_captured', { membershipId: A, teamId: BLUE }),
        ev('perk_activated', { membershipId: B, teamId: RED, perkId: 'drone' }),
        ev('player_status', { membershipId: B, status: 'hit' }),
        ev('player_status', { membershipId: B, status: 'out' }),
        ev('player_status', { membershipId: B, status: 'alive' }),
        ev('player_status', { membershipId: B, status: 'hit' }),
        ev('rush_captured', { teamId: RED, membershipIds: [B] }),
      ],
      perks: [{ perkId: 'drone', teamId: RED, createdAt: '2026-01-01T00:05:00Z', cancelledAt: null, neutralizedAt: '2026-01-01T00:06:00Z' } as never],
      tracks,
    });
    expect(r.durationMs).toBe(3600_000);
    const a = r.players.find((p) => p.membershipId === A)!;
    const b = r.players.find((p) => p.membershipId === B)!;
    expect(a).toMatchObject({ captures: 1, distanceM: 111, points: 50 + 1 });
    expect(b).toMatchObject({ perks: 1, hits: 2, objectives: 1, points: 10 + 30 });
    expect(r.mvp?.membershipId).toBe(A);
    expect(r.teams.find((t) => t.teamId === RED)).toMatchObject({ objectives: 1, perks: 1, hits: 2 });
    expect(r.perks).toEqual([{ perkId: 'drone', teamId: RED, count: 1, neutralized: 1 }]);
    expect(r.timeline.map((e) => e.type)).toEqual(['flag_captured', 'rush_captured']);
  });

  it('pas de MVP sans aucun point', () => {
    const r = gameReport({ from: '2026-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z', members: [member(A, BLUE)], events: [], perks: [], tracks: {} });
    expect(r.mvp).toBeNull();
  });

  it('carte de chaleur : un point toutes les 15 s par joueur, filtrable', () => {
    const track: TrackPoint[] = [[0, 1, 1, null], [5_000, 1, 1, null], [15_000, 2, 2, null], [31_000, 3, 3, null]];
    expect(heatPoints([[A, track]], () => true)).toEqual([[1, 1], [2, 2], [3, 3]]);
    expect(heatPoints([[A, track]], (id) => id !== A)).toEqual([]);
  });
});

describe('bilan par unité (D97)', () => {
  it('additionne les joueurs de l\'unité et de ses sous-unités, dans l\'ordre de l\'arbre', () => {
    const p = (membershipId: string, distanceM: number, captures = 0) => ({ membershipId, teamId: 't', distanceM, captures, objectives: 0, perks: 0, hits: 0, points: captures * 50 });
    const rows = unitReports(
      [p('a', 100, 1), p('b', 200), p('c', 50)],
      [{ membershipId: 'a', unitId: 'S' }, { membershipId: 'b', unitId: 'G1' }, { membershipId: 'c', unitId: null }],
      [{ id: 'G1', teamId: 't', parentId: 'S' }, { id: 'S', teamId: 't', parentId: null }],
    );
    expect(rows.map((r) => [r.unitId, r.depth, r.players, r.distanceM, r.captures])).toEqual([['S', 0, 2, 300, 1], ['G1', 1, 1, 200, 0]]);
  });
});
