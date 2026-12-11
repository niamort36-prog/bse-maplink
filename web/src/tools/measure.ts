import { bearing, distance, toMils, type LonLat } from '../objects/geometry';

/* Mesure multi-segments (§4.7) : distances, azimuts, angles aux sommets. Pur. */

export interface Segment {
  from: LonLat;
  to: LonLat;
  distance: number;
  /** Azimut vrai, en degrés [0, 360) et en millièmes OTAN [0, 6400). */
  azimuth: number;
  mils: number;
}

export interface Measurement {
  segments: Segment[];
  total: number;
  /** Changement de direction à chaque sommet intermédiaire, en degrés (− gauche, + droite). */
  turns: number[];
}

export function measure(points: readonly LonLat[]): Measurement {
  const segments: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const az = bearing(points[i - 1]!, points[i]!);
    segments.push({ from: points[i - 1]!, to: points[i]!, distance: distance(points[i - 1]!, points[i]!), azimuth: az, mils: toMils(az) });
  }
  const turns = segments.slice(1).map((s, i) => {
    const d = s.azimuth - segments[i]!.azimuth;
    return ((d + 540) % 360) - 180;
  });
  return { segments, total: segments.reduce((sum, s) => sum + s.distance, 0), turns };
}
