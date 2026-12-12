import type { MapGeometry, ZoneShape } from '@bse/shared';
import { gridLayout } from '@bse/shared';
import { circlePolygon, distance, rectangle, type LonLat } from '../objects/geometry';

/* Tracé d'une zone (§3.3) : points touchés → géométrie. Pur et testé. */

/** Nombre de points qui termine le tracé de lui-même. */
export const AUTO_FINISH: Partial<Record<ZoneShape, number>> = { rectangle: 2, circle: 2 };
export const MIN_POINTS: Record<ZoneShape, number> = { polygon: 3, rectangle: 2, circle: 2, line: 2 };

export function zoneGeometry(shape: ZoneShape, pts: readonly LonLat[]): { geometry: MapGeometry; radius: number | null } | null {
  if (pts.length < MIN_POINTS[shape]) return null;
  switch (shape) {
    case 'line':
      return { geometry: { type: 'LineString', coordinates: [...pts] }, radius: null };
    case 'rectangle':
      return { geometry: { type: 'Polygon', coordinates: [rectangle(pts[0]!, pts[1]!)] }, radius: null };
    case 'circle':
      return { geometry: { type: 'Point', coordinates: pts[0]! }, radius: Math.max(1, Math.round(distance(pts[0]!, pts[1]!))) };
    case 'polygon':
      return { geometry: { type: 'Polygon', coordinates: [[...pts, pts[0]!]] }, radius: null };
  }
}

/** Trait d'aperçu pendant le tracé. */
export function previewLine(shape: ZoneShape, pts: readonly LonLat[]): LonLat[] | null {
  if (pts.length < 2) return null;
  if (shape === 'rectangle') return rectangle(pts[0]!, pts[1]!);
  if (shape === 'circle') return circlePolygon(pts[0]!, distance(pts[0]!, pts[1]!));
  if (shape === 'polygon') return [...pts, pts[0]!];
  return [...pts];
}

/** Tailles de carré proposées, en mètres. */
export const GRID_SIZES = [10, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000] as const;

/** Première taille ronde qui donne au plus `target` carrés par côté : un point de départ lisible. */
export function autoGridSize(ring: LonLat[], target = 10): number {
  for (const s of GRID_SIZES) {
    const g = gridLayout(ring, s);
    if (Math.max(g.cols, g.rows) <= target) return s;
  }
  return 5000;
}
