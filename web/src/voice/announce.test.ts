import { describe, expect, it } from 'vitest';
import type { Zone } from '@bse/shared';
import { destination, type LonLat } from '../objects/geometry';
import { placeOf, spokenDistance, takeFresh, takeNear } from './announce';

const O: LonLat = [1.39, 45.86];
const zone = (z: Partial<Omit<Zone, 'style'>> & { style?: object }) => ({ name: 'Alpha', shape: 'circle', type: 'visual', geometry: { type: 'Point', coordinates: O }, ...z, style: { radius: 100, hideName: false, gridSize: null, ...z.style } }) as unknown as Zone;
const square = (m: number) => {
  const [w, n] = destination(destination(O, 0, m), 270, m);
  const [e, s] = destination(destination(O, 180, m), 90, m);
  return { type: 'Polygon' as const, coordinates: [[[w, n], [e, n], [e, s], [w, s], [w, n]] as LonLat[]] };
};

describe('annonces vocales (D170)', () => {
  it('lieu : zones nommées et case du quadrillage, jamais une zone au nom caché ni la zone de jeu', () => {
    const zones = [
      zone({}),
      zone({ name: 'Cache', style: { hideName: true } }),
      zone({ name: 'Terrain', type: 'playArea', style: { radius: 5000 } }),
      zone({ name: 'Bravo', shape: 'polygon', geometry: square(50) }),
      zone({ name: 'Grille', type: 'grid', shape: 'rectangle', geometry: square(150), style: { gridSize: 100 } }),
    ];
    expect(placeOf(zones, O)).toEqual({ zones: ['Alpha', 'Bravo'], cell: 'B2' });
    expect(placeOf(zones, destination(O, 90, 90))).toEqual({ zones: ['Alpha'], cell: 'C2' });
    expect(placeOf(zones, destination(O, 90, 900))).toEqual({ zones: [], cell: null });
  });

  it('nouveautés : une seule fois, ni l\'historique ni un vieux message reçu après une coupure', () => {
    const seen = new Set<string>();
    const at = (id: string, ms: number) => ({ id, createdAt: new Date(ms).toISOString() });
    const list = [at('avant', 900_000), at('vieux', 1_010_000), at('neuf', 1_090_000)];
    expect(takeFresh(list, seen, 1_000_000, 1_100_000).map((i) => i.id)).toEqual(['neuf']);
    expect(takeFresh(list, seen, 1_000_000, 1_100_000)).toEqual([]);
  });

  it('proximité : annoncé en entrant, répété seulement après être franchement sorti', () => {
    const near = new Set<string>();
    const go = (m: number) => takeNear([{ id: 'a', at: destination(O, 90, m) }], O, 100, near).length;
    expect([150, 95, 105, 95, 130, 99, 150, 90].map(go)).toEqual([0, 1, 0, 0, 0, 0, 0, 1]);
    const two = takeNear([{ id: 'loin', at: destination(O, 0, 80) }, { id: 'près', at: destination(O, 0, 20) }], O, 100, new Set());
    expect(two.map((i) => i.id)).toEqual(['près', 'loin']);
  });

  it('distance dite à la dizaine, dans l\'unité choisie', () => {
    const t = (k: string, o?: Record<string, unknown>) => `${k.split('.').pop()} ${o?.n}`;
    expect(spokenDistance(123, 'metric', t, 'fr')).toBe('m 120');
    expect(spokenDistance(999, 'metric', t, 'fr')).toBe('km 1');
    expect(spokenDistance(1440, 'metric', t, 'fr')).toBe('km 1,4');
    expect(spokenDistance(100, 'yards', t, 'fr')).toBe('yd 110');
  });
});
