import { bearing, distance, type LonLat } from '../objects/geometry';

/*
 * Cheminement par points de passage (§4.7) : local à l'appareil, comme la mesure
 * (D38). Le joueur pose ses points, puis l'app suit sa position et le prévient à
 * chaque point franchi. Pur.
 */

/** Rayons de passage proposés (m) : un point est franchi à moins de cette distance. */
export const ROUTE_RADII = [10, 20, 30, 50] as const;
export const DEFAULT_ROUTE_RADIUS = 20;

export interface RouteStep {
  /** Index du prochain point à atteindre ; égal au nombre de points une fois arrivé. */
  next: number;
  /** Points franchis par cette position (vides si aucun). */
  reached: number[];
}

/**
 * Avance le parcours d'après une position : le prochain point est franchi s'il est
 * à moins du rayon. Un point plus loin dans la liste qui est atteint fait sauter
 * ceux d'avant (raccourci, point manqué) : ils comptent comme franchis.
 */
export function advanceRoute(points: readonly LonLat[], next: number, position: LonLat, radius: number): RouteStep {
  for (let i = points.length - 1; i >= next; i--) {
    if (distance(position, points[i]!) <= radius) {
      return { next: i + 1, reached: Array.from({ length: i + 1 - next }, (_, k) => next + k) };
    }
  }
  return { next, reached: [] };
}

/** Distance et azimut vers le prochain point, et distance restante par le parcours. */
export function routeGuidance(points: readonly LonLat[], next: number, position: LonLat): { distance: number; azimuth: number; remaining: number } | null {
  const target = points[next];
  if (!target) return null;
  let remaining = distance(position, target);
  for (let i = next; i < points.length - 1; i++) remaining += distance(points[i]!, points[i + 1]!);
  return { distance: distance(position, target), azimuth: bearing(position, target), remaining };
}
