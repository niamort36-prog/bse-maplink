import { describe, expect, it } from 'vitest';
import type { LiveMember, LiveSnapshot } from '@bse/shared';
import { buildMapSymbols, hiddenSubtree, type UnitFilter } from './features';

const NOW = Date.parse('2026-01-01T00:01:00Z');
const T_BLUE = '00000000-0000-4000-8000-0000000000b1';
const T_RED = '00000000-0000-4000-8000-0000000000e1';
const member = (id: string, teamId: string, extra: Partial<LiveMember> = {}): LiveMember => ({
  membershipId: id,
  nickname: id,
  callsign: null,
  individualRole: 'rifleman',
  level: 5,
  teamId,
  unitId: null,
  status: 'alive',
  online: true,
  position: { lon: 2, lat: 47, accuracy: 5, heading: 92, recordedAt: '2026-01-01T00:00:50Z' },
  ...extra,
});
const snapshot = (members: LiveMember[]): LiveSnapshot => ({
  gameId: '00000000-0000-4000-8000-000000000001',
  gameStatus: 'running',
  serverTime: '2026-01-01T00:01:00Z',
  aggregationZoom: 15,
  quickMessages: [],
  view: 'omniscient',
  teams: [
    { id: T_BLUE, name: 'Bleus', color: '#123456' },
    { id: T_RED, name: 'Rouges', color: '#654321' },
  ],
  units: [{ id: 'g1', teamId: T_BLUE, parentId: null, kind: 'squad', name: 'ALPHA', radioFrequency: '446.006', leaderMembershipId: null, symbol: 'recon', color: '#FF0000' }],
  members,
});

describe('symboles de la carte', () => {
  it('côté joueur : ma propre équipe en ami (BLUFOR), l\'autre en hostile (REDFOR)', () => {
    const symbols = buildMapSymbols(snapshot([member('a', T_BLUE), member('r', T_RED)]), 17, { teamId: T_RED, omniscient: false }, NOW);
    expect(symbols.find((s) => s.id === 'r')?.spec.sidc[3]).toBe('3');
    expect(symbols.find((s) => s.id === 'a')?.spec.sidc[3]).toBe('6');
    expect(symbols.every((s) => s.spec.fill === null)).toBe(true);
  });
  it('côté orga : vraies couleurs d\'équipe', () => {
    const symbols = buildMapSymbols(snapshot([member('a', T_BLUE)]), 17, { teamId: null, omniscient: true }, NOW);
    expect(symbols[0]?.spec.fill).toBe('#123456');
  });
  it('ne dessine pas le joueur lui-même (marqueur « moi » à part)', () => {
    const symbols = buildMapSymbols(snapshot([member('a', T_BLUE)]), 17, { teamId: T_BLUE, omniscient: false, selfId: 'a' }, NOW);
    expect(symbols).toEqual([]);
  });
  it('au dézoom, l\'escouade se replie en un symbole avec nom et fréquence', () => {
    const s = snapshot([member('a', T_BLUE, { unitId: 'g1' }), member('b', T_BLUE, { unitId: 'g1', level: 4 })]);
    const symbols = buildMapSymbols(s, 13, { teamId: T_BLUE, omniscient: false }, NOW);
    expect(symbols).toHaveLength(1);
    expect(symbols[0]).toMatchObject({ kind: 'unit', spec: { topLeft: 'ALPHA', bottomLeft: '446.006' } });
    expect(symbols[0]?.spec.sidc.slice(8, 10)).toBe('12');
  });
  it('l\'escouade se place sur moi si je suis son chef, même si je ne suis pas dessiné', () => {
    const s = snapshot([
      member('moi', T_BLUE, { unitId: 'g1', level: 4, position: { lon: 3, lat: 48, accuracy: 5, heading: null, recordedAt: '2026-01-01T00:00:50Z' } }),
      member('b', T_BLUE, { unitId: 'g1' }),
    ]);
    const [unit] = buildMapSymbols(s, 13, { teamId: T_BLUE, omniscient: false, selfId: 'moi' }, NOW);
    expect(unit).toMatchObject({ lon: 3, lat: 48 });
  });
  it('estompe un membre déconnecté ou silencieux depuis plus d\'une minute', () => {
    const s = snapshot([
      member('off', T_BLUE, { online: false }),
      member('old', T_BLUE, { position: { lon: 2, lat: 47, accuracy: 5, heading: null, recordedAt: '2026-01-01T00:00:00Z' } }),
      member('ok', T_BLUE),
    ]);
    const stale = Object.fromEntries(buildMapSymbols(s, 17, { teamId: T_BLUE, omniscient: false }, NOW + 1).map((x) => [x.id, x.stale]));
    expect(stale).toEqual({ off: true, old: true, ok: false });
  });
  it('Marshall : symbole neutre « police militaire », gardé au dézoom et avec « sections seulement » (D93)', () => {
    const ref = { ...member('ref', T_BLUE), teamId: null, marshal: true };
    const snap = snapshot([member('a', T_BLUE, { unitId: 'g1' }), ref]);
    const close = buildMapSymbols(snap, 17, { teamId: T_RED, omniscient: false }, NOW).find((s) => s.id === 'ref');
    expect(close?.spec.sidc).toBe('10041000001412000000');
    expect(buildMapSymbols(snap, 10, { teamId: T_RED, omniscient: false }, NOW).map((s) => s.id).sort()).toEqual(['ref', 'unit:g1']);
    const sections: UnitFilter = { display: 'sections', hiddenUnits: new Set(), hiddenTeams: new Set() };
    expect(buildMapSymbols(snap, 17, { teamId: null, omniscient: true, filter: sections }, NOW).map((s) => s.id)).toContain('ref');
  });
  it('arrondit le cap au quart de quadrant pour limiter les images', () => {
    expect(buildMapSymbols(snapshot([member('a', T_BLUE)]), 17, { teamId: T_BLUE, omniscient: false }, NOW)[0]?.spec.heading).toBe(90);
  });
});

describe('ORBAT sur la carte (§4.9)', () => {
  it('au dézoom, le symbole d\'escouade porte son symbole, son nom, sa fréquence et sa couleur', () => {
    const symbols = buildMapSymbols(snapshot([member('a', T_BLUE, { unitId: 'g1' })]), 12, { teamId: T_BLUE, omniscient: false }, NOW);
    const unit = symbols.find((s) => s.kind === 'unit')!;
    expect(unit.spec.sidc.slice(10, 16)).toBe('121300');
    expect(unit.spec).toMatchObject({ topLeft: 'ALPHA', bottomLeft: '446.006', accent: '#FF0000' });
  });
  it('en zoom proche, le chef affiche le nom et la fréquence de son escouade', () => {
    const snap = snapshot([member('sl', T_BLUE, { unitId: 'g1' }), member('a', T_BLUE, { unitId: 'g1' })]);
    snap.units[0]!.leaderMembershipId = 'sl';
    const symbols = buildMapSymbols(snap, 17, { teamId: T_BLUE, omniscient: false }, NOW);
    expect(symbols.find((s) => s.id === 'sl')!.spec).toMatchObject({ topLeft: 'ALPHA', bottomLeft: '446.006' });
    expect(symbols.find((s) => s.id === 'a')!.spec).toMatchObject({ topLeft: null, accent: '#FF0000' });
  });

  describe('filtre d\'affichage des unités', () => {
    // Section S1 > groupes G1 (chef b1) et G2 ; b0 sans unité.
    const units = [
      { id: 's1', teamId: T_BLUE, parentId: null, kind: 'section', name: 'SECTION 1', radioFrequency: null, leaderMembershipId: 'b3', symbol: 'infantry', color: null },
      { id: 'g1', teamId: T_BLUE, parentId: 's1', kind: 'squad', name: 'ALPHA', radioFrequency: null, leaderMembershipId: 'b1', symbol: 'infantry', color: null },
      { id: 'g2', teamId: T_BLUE, parentId: 's1', kind: 'squad', name: 'BRAVO', radioFrequency: null, leaderMembershipId: null, symbol: 'infantry', color: null },
    ];
    const snap: LiveSnapshot = {
      ...snapshot([member('b0', T_BLUE), member('b1', T_BLUE, { unitId: 'g1' }), member('b2', T_BLUE, { unitId: 'g2' }), member('b3', T_BLUE, { unitId: 's1' }), member('r1', T_RED)]),
      units,
    };
    const f = (x: Partial<UnitFilter>): UnitFilter => ({ display: 'auto', hiddenUnits: new Set(), hiddenTeams: new Set(), ...x });
    const ids = (filter: UnitFilter, zoom = 17) => buildMapSymbols(snap, zoom, { teamId: null, omniscient: true, filter }, NOW).map((s) => s.id).sort();

    it('une unité masquée emporte ses sous-unités', () => {
      expect([...hiddenSubtree(units, new Set(['s1']))].sort()).toEqual(['g1', 'g2', 's1']);
      expect(ids(f({ hiddenUnits: new Set(['g1']) }))).toEqual(['b0', 'b2', 'b3', 'r1']);
      expect(ids(f({ hiddenUnits: new Set(['s1']) }))).toEqual(['b0', 'r1']);
    });

    it('une équipe masquée disparaît', () => {
      expect(ids(f({ hiddenTeams: new Set([T_RED]) }))).toEqual(['b0', 'b1', 'b2', 'b3']);
    });

    it('« groupes seulement » : un symbole par unité même de près, sans joueurs isolés', () => {
      expect(ids(f({ display: 'units' }))).toEqual(['unit:g1', 'unit:g2', 'unit:s1']);
    });

    it('« sections seulement » : les groupes remontent à leur section', () => {
      expect(ids(f({ display: 'sections' }))).toEqual(['unit:s1']);
    });
  });
});
