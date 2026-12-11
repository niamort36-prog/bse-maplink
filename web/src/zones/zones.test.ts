import { describe, expect, it } from 'vitest';
import { zoneInputSchema } from '@bse/shared';
import { previewLine, zoneGeometry } from './draw';

describe('tracé de zone', () => {
  it('polygone fermé, accepté par le schéma serveur', () => {
    const g = zoneGeometry('polygon', [[2, 47], [2.01, 47], [2.01, 47.01]])!;
    expect(g.geometry).toEqual({ type: 'Polygon', coordinates: [[[2, 47], [2.01, 47], [2.01, 47.01], [2, 47]]] });
    expect(zoneInputSchema.safeParse({ name: 'Z', shape: 'polygon', geometry: g.geometry }).success).toBe(true);
  });
  it('pas assez de points : rien', () => {
    expect(zoneGeometry('polygon', [[2, 47], [2.01, 47]])).toBeNull();
    expect(previewLine('line', [[2, 47]])).toBeNull();
  });
  it('cercle : centre + rayon en mètres', () => {
    const g = zoneGeometry('circle', [[2, 47], [2, 47.001]])!;
    expect(g.geometry.type).toBe('Point');
    expect(g.radius).toBeGreaterThan(105);
    expect(g.radius).toBeLessThan(118);
  });
  it('rectangle depuis deux coins', () => {
    const g = zoneGeometry('rectangle', [[2, 47], [2.01, 47.01]])!;
    expect(g.geometry.type === 'Polygon' && g.geometry.coordinates[0]).toHaveLength(5);
  });
});
