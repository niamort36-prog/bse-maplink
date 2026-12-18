import { describe, expect, it } from 'vitest';
import type { LonLat } from '../objects/geometry';
import { advanceRoute, routeGuidance } from './route';

// Trois points à ~110 m d'intervalle vers le nord.
const P: LonLat[] = [
  [2, 47],
  [2, 47.001],
  [2, 47.002],
];

describe('cheminement par points de passage', () => {
  it('franchit le prochain point à moins du rayon, pas au-delà', () => {
    expect(advanceRoute(P, 0, [2, 47.0001], 20)).toEqual({ next: 1, reached: [0] });
    expect(advanceRoute(P, 1, [2, 47.0005], 20)).toEqual({ next: 1, reached: [] });
  });

  it('un point plus loin atteint fait compter ceux d\'avant', () => {
    expect(advanceRoute(P, 0, [2, 47.002], 20)).toEqual({ next: 3, reached: [0, 1, 2] });
  });

  it('guide vers le prochain point : azimut nord, distance restante par le parcours', () => {
    const g = routeGuidance(P, 1, [2, 47.0005])!;
    expect(Math.round(g.azimuth)).toBe(0);
    expect(g.distance).toBeGreaterThan(50);
    expect(g.distance).toBeLessThan(60);
    expect(g.remaining).toBeGreaterThan(160);
    expect(routeGuidance(P, 3, [2, 47])).toBeNull();
  });
});
