import type { Polygon, Zone } from '@bse/shared';
import { circlePolygon, type LonLat } from '@web/objects/geometry';
import type { Limits } from './protocol';

/** Contour fermé d'une zone, ou null pour une ligne. */
export function zoneRing(z: Pick<Zone, 'geometry' | 'style'>): LonLat[] | null {
  if (z.geometry.type === 'Polygon') return z.geometry.coordinates[0]!;
  if (z.geometry.type === 'Point' && z.style.radius) return circlePolygon(z.geometry.coordinates, z.style.radius);
  return null;
}

/** Limites du terrain, toujours reprises de MapLink : zones de jeu vues par l'équipe, sinon emprise, sinon rien. */
export function limitsOf(zones: readonly Zone[], bounds: Polygon | null): Limits {
  const areas = zones
    .filter((z) => z.type === 'playArea')
    .map(zoneRing)
    .filter((r) => r !== null);
  if (areas.length) return { source: 'playArea', areas };
  return bounds ? { source: 'bounds', areas: [bounds.coordinates[0]!] } : { source: null, areas: [] };
}

export function insideRing([x, y]: LonLat, ring: readonly LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const insideLimits = (l: Limits, p: LonLat) => l.areas.some((ring) => insideRing(p, ring));
