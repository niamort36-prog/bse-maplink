import { describe, expect, it } from 'vitest';
import type { MapObject } from '@bse/shared';
import { applyOutbox, newId, type OutboxOp } from './outbox';
import { changeFor, movedWith } from './many';
import { arrowHead, axisArrow, bearing, capsulePolygon, cardinal, circlePolygon, distance, formatBearing, formatDistance, rectangle, simplify, toMils } from './geometry';

const G = 'game';
const owner = { membershipId: 'me', name: 'MOI', teamId: 't', unitId: null };
const obj = (id: string, over: Partial<MapObject> = {}): MapObject => ({
  id,
  gameId: G,
  kind: 'marker',
  geometry: { type: 'Point', coordinates: [2, 47] },
  style: { iconKey: 'infantry', affiliation: 'hostile', color: '#FFD24D', width: 3, dashed: false, pattern: 'none', fill: false, fillPattern: 'solid', arrowStyle: 'line', fillOpacity: 0.2, radius: null, photoId: null, showTime: true },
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
    // Traînée poussée par le vent (D171) : fermée, et tout le contour à 24 m de la ligne.
    const trail = capsulePolygon([2, 47], [2, 47.001], 24);
    expect(trail.at(-1)).toEqual(trail[0]);
    for (const p of trail) expect(distance(p, [2, Math.min(47.001, Math.max(47, p[1]))])).toBeCloseTo(24, 0);
    const ring = circlePolygon([2, 47], 100, 16);
    expect(ring).toHaveLength(17);
    for (const p of ring) expect(distance([2, 47], p)).toBeCloseTo(100, 3);
  });
  it('la pointe de flèche part de l\'extrémité', () => {
    const head = arrowHead([[2, 47], [2, 47.001]])!;
    expect(head[0]).toEqual([2, 47.001]);
    expect(head.at(-1)).toEqual([2, 47.001]);
  });
  it('pointe d\'un tracé à main levée : taille normale malgré un dernier segment minuscule', () => {
    const head = arrowHead([[2, 47], [2, 47.001], [2.00001, 47.001001]])!;
    expect(distance(head[0]!, head[1]!)).toBeGreaterThan(10);
  });
  it('tracé à main levée allégé : droites réduites, angles et boucles gardés', () => {
    const p = (x: number, y: number) => ({ x, y });
    expect(simplify([p(0, 0), p(5, 1), p(10, 0), p(10, 5), p(10, 10)], 2)).toEqual([p(0, 0), p(10, 0), p(10, 10)]);
    expect(simplify([p(0, 0), p(10, 0), p(10, 10), p(0, 10), p(0, 0)], 2)).toHaveLength(5);
  });
  it('rectangle fermé à 5 points', () => {
    expect(rectangle([0, 0], [1, 1])).toEqual([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);
  });
  it('millièmes OTAN', () => {
    expect(toMils(90)).toBe(1600);
    expect(toMils(360)).toBe(0);
  });
  it('distances dans l\'unité choisie (D74)', () => {
    expect(formatDistance(250)).toBe('250 m');
    expect(formatDistance(3200, 'metric')).toBe('3.20 km');
    expect(formatDistance(100, 'imperial')).toBe('328 ft');
    expect(formatDistance(100, 'yards')).toBe('109 yd');
    expect(formatDistance(3200, 'imperial')).toBe('1.99 mi');
  });
  it('azimuts en degrés, millièmes ou les deux (D74)', () => {
    expect([0, 22, 23, 271, 338, 359].map(cardinal)).toEqual(['N', 'N', 'NE', 'W', 'N', 'N']);
    expect(formatBearing(90)).toBe('90° · 1600 ‰');
    expect(formatBearing(90, 'deg')).toBe('90°');
    expect(formatBearing(5.6, 'mils')).toBe('0100 ‰');
  });
});

describe('flèche axe d\'effort', () => {
  it('deux bords parallèles, une pointe plus large, arrière ouvert', () => {
    const line: [number, number][] = [[2, 47], [2, 47.01]];
    const out = axisArrow(line)!;
    // gauche (2) + aile, pointe, aile + droite (2)
    expect(out).toHaveLength(7);
    expect(out[3]).toEqual(line[1]);
    const halfBody = distance(out[0]!, line[0]!);
    const wing = distance(out[2]!, out[4]!) / 2;
    expect(halfBody).toBeGreaterThan(10);
    expect(wing).toBeGreaterThan(halfBody * 2);
    // L'arrière n'est pas refermé.
    expect(out[0]).not.toEqual(out.at(-1));
    expect(axisArrow([[2, 47]])).toBeNull();
  });
  it('suit les coudes du tracé', () => {
    expect(axisArrow([[2, 47], [2, 47.01], [2.01, 47.02]])!.length).toBe(9);
  });
});

describe('heure sur la carte (D70)', () => {
  it("l'heure est écrite sauf si l'objet la masque ; le « ⟳ » d'attente reste", async () => {
    const { objectTimeText, hhmm } = await import('./render');
    const at = '2026-01-01T10:05:00.000Z';
    expect(objectTimeText({ updatedAt: at, style: {} })).toBe(hhmm(at));
    expect(objectTimeText({ updatedAt: at, style: { showTime: true }, pending: true })).toBe(`⟳ ${hhmm(at)}`);
    expect(objectTimeText({ updatedAt: at, style: { showTime: false } })).toBe('');
    expect(objectTimeText({ updatedAt: at, style: { showTime: false }, pending: true })).toBe('⟳');
  });
});

describe('plusieurs objets à la fois (D168)', () => {
  it('déplace le groupe en gardant les écarts avec le premier', () => {
    const a = obj('a');
    const line = obj('l', { kind: 'line', geometry: { type: 'LineString', coordinates: [[2.1, 47], [2.2, 47.1]] } });
    const [first, second] = movedWith(a, [a, line], [3, 48]);
    expect(first!.geometry).toEqual({ type: 'Point', coordinates: [3, 48] });
    const coords = (second!.geometry as { coordinates: number[][] }).coordinates;
    expect(coords[0]![0]).toBeCloseTo(3.1);
    expect(coords[1]![1]).toBeCloseTo(48.1);
  });
  it('ne change que ce qui est demandé, et seulement là où cela a un sens', () => {
    expect(changeFor(obj('a'), { affiliation: 'friend' }, false)).toEqual({ style: { affiliation: 'friend' } });
    const line = obj('l', { kind: 'line' });
    expect(changeFor(line, { affiliation: 'friend' }, false)).toBeNull();
    expect(changeFor(line, { color: '#FFFFFF' }, false)).toEqual({ style: { color: '#FFFFFF' } });
    expect(changeFor(line, { color: '#FFFFFF', share: { shareScope: 'unit', recipientMembershipId: null } }, false)).toEqual({ style: { color: '#FFFFFF' } });
    // L'orga ne repartage pas l'objet d'un joueur.
    expect(changeFor(line, { share: { shareScope: 'all', recipientMembershipId: null } }, true)).toBeNull();
  });
});
