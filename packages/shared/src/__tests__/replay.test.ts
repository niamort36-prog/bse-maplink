import { describe, expect, it } from 'vitest';
import {
  BLUFOR_COLOR,
  drawBlufor,
  frameAt,
  markerKind,
  mergeTrack,
  objectsAt,
  perksAt,
  playedSpan,
  positionAt,
  replayTeamColors,
  REPLAY_HIDE_AFTER_MS,
  statusesAt,
  trailAt,
  zonesAt,
  type MapObject,
  type PerkActivation,
  type ReplayEvent,
  type ReplayMeta,
  type TrackPoint,
  type Zone,
} from '../index.js';

const T0 = Date.parse('2026-12-11T10:00:00Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const track: TrackPoint[] = [
  [T0, 2.0, 47.0, 90],
  [T0 + 10_000, 2.001, 47.0, 90],
  [T0 + 20_000, 2.002, 47.001, 0],
  // Longue coupure : pas d'interpolation par-dessus.
  [T0 + 600_000, 2.01, 47.01, null],
];

describe('replay : positions (§3.8)', () => {
  it('interpole entre deux points proches', () => {
    const p = positionAt(track, T0 + 5_000)!;
    expect(p.lon).toBeCloseTo(2.0005, 6);
    expect(p.at).toBe(T0);
  });
  it('rien avant le premier point ; immobile pendant une coupure ; disparu après une longue absence', () => {
    expect(positionAt(track, T0 - 1)).toBeNull();
    expect(positionAt(track, T0 + 300_000)).toMatchObject({ lon: 2.002, lat: 47.001 });
    expect(positionAt(track, T0 + 600_000 + REPLAY_HIDE_AFTER_MS + 1)).toBeNull();
  });
  it('fusion des tranches : triée et sans doublon', () => {
    const merged = mergeTrack(track.slice(2), [track[0]!, track[1]!, track[2]!]);
    expect(merged.map((p) => p[0])).toEqual(track.map((p) => p[0]));
    // Tranche suivante, qui commence par le dernier point déjà connu.
    expect(mergeTrack(track.slice(0, 2), track.slice(1))).toEqual(track);
  });
  it('traînée des dernières secondes, terminée à la position courante', () => {
    const trail = trailAt(track, T0 + 15_000, 12_000);
    expect(trail[0]).toEqual([2.001, 47.0]);
    expect(trail.at(-1)![0]).toBeCloseTo(2.0015, 6);
    expect(trailAt(track, T0 - 1, 60_000)).toEqual([]);
  });
});

describe('replay : état de la carte à l\'instant t', () => {
  const obj = (label: string) => ({ id: 'o1', teamId: 'blue', label }) as unknown as MapObject;
  it('objets : apparition, modification, suppression au bon moment', () => {
    const versions = [
      { objectId: 'o1', action: 'create' as const, at: iso(1_000), object: obj('A') },
      { objectId: 'o1', action: 'update' as const, at: iso(5_000), object: obj('B') },
      { objectId: 'o1', action: 'delete' as const, at: iso(9_000), object: obj('B') },
    ];
    expect(objectsAt(versions, T0)).toEqual([]);
    expect(objectsAt(versions, T0 + 2_000).map((o) => o.label)).toEqual(['A']);
    expect(objectsAt(versions, T0 + 6_000).map((o) => o.label)).toEqual(['B']);
    expect(objectsAt(versions, T0 + 9_000)).toEqual([]);
  });
  it('zones : supprimée = absente', () => {
    const z = { id: 'z1', name: 'Village' } as Zone;
    const versions = [
      { zoneId: 'z1', at: iso(0), zone: z },
      { zoneId: 'z1', at: iso(5_000), zone: null },
    ];
    expect(zonesAt(versions, T0 + 1).map((x) => x.name)).toEqual(['Village']);
    expect(zonesAt(versions, T0 + 5_000)).toEqual([]);
  });
  it('perks : vivants entre lancement et fin, neutralisation à son heure, annulation', () => {
    const drone = { id: 'd', perkId: 'drone', teamId: 'blue', createdAt: iso(0), startsAt: iso(30_000), endsAt: iso(300_000), neutralizedAt: iso(100_000), cancelledAt: null } as PerkActivation;
    const cancelled = { ...drone, id: 'c', neutralizedAt: null, cancelledAt: iso(50_000) };
    expect(perksAt([drone], T0 + 50_000)[0]!.neutralizedAt).toBeNull();
    expect(perksAt([drone], T0 + 150_000)[0]!.neutralizedAt).toBe(iso(100_000));
    expect(perksAt([drone], T0 + 300_000)).toEqual([]);
    expect(perksAt([cancelled], T0 + 60_000)).toEqual([]);
  });
  it('le jeu : du premier « en cours » au dernier « terminée » (D124)', () => {
    const ev = (ms: number, status: string) => ({ type: 'game_status', occurredAt: iso(ms), payload: { status } }) as unknown as ReplayEvent;
    const events = [ev(1_000, 'open'), ev(5_000, 'running'), ev(6_000, 'paused'), ev(7_000, 'running'), ev(9_000, 'ended')];
    expect(playedSpan(events, T0, T0 + 20_000)).toEqual({ from: T0 + 5_000, to: T0 + 9_000 });
    expect(playedSpan([], T0, T0 + 20_000)).toEqual({ from: T0, to: T0 + 20_000 });
  });
  it('statuts rejoués dans l\'ordre', () => {
    const ev = (ms: number, status: string) => ({ type: 'player_status', occurredAt: iso(ms), payload: { membershipId: 'm1', status } }) as unknown as ReplayEvent;
    const events = [ev(1_000, 'hit'), ev(5_000, 'alive')];
    expect(statusesAt(events, T0 + 2_000).get('m1')).toBe('hit');
    expect(statusesAt(events, T0 + 6_000).get('m1')).toBe('alive');
  });
});

describe('replay : point de vue et couleurs (§3.8, §4.3)', () => {
  const meta = {
    game: { id: 'g', name: 'Op', status: 'ended', bounds: null, defaultBasemap: 'ign-plan', aggregationZoom: 15 },
    teams: [{ id: 'blue', name: 'Faucons', color: '#00f' }, { id: 'red', name: 'Vipères', color: '#f00' }, { id: 'green', name: 'Lynx', color: '#0f0' }],
    units: [],
    events: [],
    members: [
      { membershipId: 'b1', nickname: 'B1', callsign: null, individualRole: 'rifleman', level: 5, teamId: 'blue', unitId: null, removedAt: null },
      { membershipId: 'r1', nickname: 'R1', callsign: null, individualRole: 'rifleman', level: 5, teamId: 'red', unitId: null, removedAt: null },
      { membershipId: 'r2', nickname: 'R2', callsign: null, individualRole: 'rifleman', level: 5, teamId: 'red', unitId: null, removedAt: iso(1_000) },
    ],
  } as unknown as ReplayMeta;
  const tracks = { b1: [[T0, 2, 47, null]], r1: [[T0, 2.001, 47, null]], r2: [[T0, 2.5, 47, null]] } as Record<string, TrackPoint[]>;

  it('vue globale : tout le monde, sauf les joueurs déjà retirés', () => {
    expect(frameAt({ meta, tracks, t: T0, view: null, perks: [] }).members.map((m) => m.membershipId)).toEqual(['b1', 'r1', 'r2']);
    expect(frameAt({ meta, tracks, t: T0 + 2_000, view: null, perks: [] }).members.map((m) => m.membershipId)).toEqual(['b1', 'r1']);
  });
  it('vue d\'une équipe : ses joueurs, plus les ennemis sous un de ses drones actifs', () => {
    expect(frameAt({ meta, tracks, t: T0, view: 'blue', perks: [] }).members.map((m) => m.membershipId)).toEqual(['b1']);
    const drone = { id: 'd', perkId: 'drone', teamId: 'blue', center: [2.001, 47], radius: 100, startsAt: iso(0), neutralizedAt: null } as unknown as PerkActivation;
    expect(frameAt({ meta, tracks, t: T0, view: 'blue', perks: [drone] }).members.map((m) => m.membershipId)).toEqual(['b1', 'r1']);
    expect(frameAt({ meta, tracks, t: T0, view: 'blue', perks: [{ ...drone, neutralizedAt: iso(0) }] }).members).toHaveLength(1);
  });
  it('filtre d\'équipe', () => {
    expect(frameAt({ meta, tracks, t: T0, view: null, perks: [], hiddenTeams: new Set(['red']) }).members.map((m) => m.membershipId)).toEqual(['b1']);
  });
  it('tirage BLUFOR : bleu pour l\'équipe tirée, nuances de rouge distinctes pour les autres, ou vraies couleurs', () => {
    expect(drawBlufor(['a', 'b', 'c'], 0.99)).toBe('c');
    expect(drawBlufor([], 0.5)).toBeNull();
    const colors = replayTeamColors(meta.teams, 'red', false);
    expect(colors.get('red')).toBe(BLUFOR_COLOR);
    expect(colors.get('blue')).not.toBe(colors.get('green'));
    expect(replayTeamColors(meta.teams, 'red', true).get('red')).toBe('#f00');
  });
  it('repères de la frise par famille', () => {
    expect(markerKind({ type: 'game_status', isKeyEvent: true })).toBe('game');
    expect(markerKind({ type: 'perk_activated', isKeyEvent: false })).toBe('perk');
    expect(markerKind({ type: 'zone_enter', isKeyEvent: true })).toBe('zone');
    expect(markerKind({ type: 'zone_updated', isKeyEvent: false })).toBeNull();
  });
});
