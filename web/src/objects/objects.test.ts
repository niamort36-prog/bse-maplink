import { describe, expect, it } from 'vitest';
import type { MapObject } from '@bse/shared';
import { applyOutbox, newId, type OutboxOp } from './outbox';
import { arrowHead, bearing, circlePolygon, distance, rectangle, toMils } from './geometry';

const G = 'game';
const owner = { membershipId: 'me', name: 'MOI', teamId: 't', unitId: null };
const obj = (id: string, over: Partial<MapObject> = {}): MapObject => ({
  id,
  gameId: G,
  kind: 'marker',
  geometry: { type: 'Point', coordinates: [2, 47] },
  style: { iconKey: 'infantry', affiliation: 'hostile', color: '#FFD24D', width: 3, dashed: false, pattern: 'none', fill: false, fillPattern: 'solid', fillOpacity: 0.2, radius: null },
  label: '',
  comment: '',
  shareScope: 'team',
  teamId: 't',
  unitId: null,
  recipientMembershipId: null,
  ownerMembershipId: 'me',
  ownerName: 'MOI',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  ...over,
});

describe('file hors ligne', () => {
  const create: OutboxOp = {
    op: 'create',
    gameId: G,
    id: 'n',
    at: Date.parse('2026-01-01T10:05:00Z'),
    body: { id: 'n', kind: 'marker', geometry: { type: 'Point', coordinates: [2, 47] }, style: { iconKey: 'rally-point' } },
  };
  it('montre tout de suite un marqueur posé hors ligne, marqué « en attente »', () => {
    const shown = applyOutbox(new Map(), [create], G, owner);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ id: 'n', pending: true, ownerName: 'MOI', updatedAt: '2026-01-01T10:05:00.000Z' });
  });
  it('une fois reçu du serveur, la version serveur fait foi', () => {
    const shown = applyOutbox(new Map([['n', obj('n')]]), [create], G, owner);
    expect(shown[0]?.pending).toBeUndefined();
  });
  it('applique modification et suppression en attente', () => {
    const server = new Map([['a', obj('a')], ['b', obj('b')]]);
    const shown = applyOutbox(
      server,
      [
        { op: 'update', gameId: G, id: 'a', at: 0, body: { style: { affiliation: 'friend' } } },
        { op: 'delete', gameId: G, id: 'b', at: 0 },
      ],
      G,
      owner,
    );
    expect(shown.map((o) => o.id)).toEqual(['a']);
    expect(shown[0]?.style).toMatchObject({ affiliation: 'friend', iconKey: 'infantry' });
  });
  it('ignore les actions d\'une autre partie', () => {
    expect(applyOutbox(new Map(), [{ ...create, gameId: 'autre' }], G, owner)).toEqual([]);
  });
  it('fabrique des UUID v4 valides', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('géométrie', () => {
  it('azimut et distance', () => {
    expect(bearing([2, 47], [2, 48])).toBeCloseTo(0, 5);
    expect(bearing([2, 47], [3, 47])).toBeCloseTo(90, 0);
    expect(distance([0, 0], [0, 1])).toBeCloseTo(111_195, -2);
  });
  it('un cercle reste à son rayon', () => {
    const ring = circlePolygon([2, 47], 100, 16);
    expect(ring).toHaveLength(17);
    for (const p of ring) expect(distance([2, 47], p)).toBeCloseTo(100, 3);
  });
  it('la pointe de flèche part de l\'extrémité', () => {
    const head = arrowHead([[2, 47], [2, 47.001]])!;
    expect(head[0]).toEqual([2, 47.001]);
    expect(head.at(-1)).toEqual([2, 47.001]);
  });
  it('rectangle fermé à 5 points', () => {
    expect(rectangle([0, 0], [1, 1])).toEqual([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);
  });
  it('millièmes OTAN', () => {
    expect(toMils(90)).toBe(1600);
    expect(toMils(360)).toBe(0);
  });
});
