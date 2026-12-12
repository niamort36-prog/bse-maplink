import type { EscortState, Zone } from '@bse/shared';
import { bearing, destination, distance, type LonLat } from '../objects/geometry';

/** Centre approximatif d'une zone et son « rayon » (pour raccourcir les flèches au bord). Pur. */
export function zoneAnchor(z: Pick<Zone, 'shape' | 'geometry' | 'style'>): { center: LonLat; radius: number } | null {
  const g = z.geometry as { type: string; coordinates: unknown };
  if (g.type === 'Point') return { center: g.coordinates as LonLat, radius: z.style.radius ?? 0 };
  if (g.type !== 'Polygon') return null;
  const ring = (g.coordinates as LonLat[][])[0]!;
  const pts = ring.length > 1 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  if (!pts.length) return null;
  const center: LonLat = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  const radius = pts.reduce((a, p) => a + distance(center, p), 0) / pts.length;
  return { center, radius: radius * 0.7 };
}

export interface EscortArrow {
  from: string;
  to: string;
  line: [LonLat, LonLat];
  head: LonLat[];
  /** Le tronçon est déjà parcouru (étape d'arrivée faite). */
  done: boolean;
}

const HEAD_M = 18;

/**
 * Flèches de l'ordre imposé (D77), comme celles des drapeaux : d'une étape à
 * la suivante, raccourcies au bord des zones. Seulement si l'ordre compte, et
 * entre zones que l'appelant voit. Pur.
 */
export function escortArrows(state: Pick<EscortState, 'ordered' | 'steps'>, zones: readonly Zone[]): EscortArrow[] {
  if (!state.ordered) return [];
  const byId = new Map(zones.map((z) => [z.id, z]));
  const out: EscortArrow[] = [];
  for (let i = 1; i < state.steps.length; i++) {
    const a = byId.get(state.steps[i - 1]!.zoneId);
    const b = byId.get(state.steps[i]!.zoneId);
    const pa = a && zoneAnchor(a);
    const pb = b && zoneAnchor(b);
    if (!pa || !pb) continue;
    const d = distance(pa.center, pb.center);
    const gapA = Math.min(pa.radius + 8, d * 0.3);
    const gapB = Math.min(pb.radius + 8, d * 0.3);
    if (d - gapA - gapB < 10) continue;
    const az = bearing(pa.center, pb.center);
    const start = destination(pa.center, az, gapA);
    const tip = destination(pa.center, az, d - gapB);
    const back = az + 180;
    out.push({
      from: a!.id,
      to: b!.id,
      line: [start, tip],
      head: [tip, destination(tip, back - 28, HEAD_M), destination(tip, back + 28, HEAD_M), tip],
      done: state.steps[i]!.done === true,
    });
  }
  return out;
}
