/** Géométrie d'affichage et de mesure, sur la sphère. Pure et testée. */
export type LonLat = [number, number];
const R = 6_371_008.8;
const rad = Math.PI / 180;

export function destination([lon, lat]: LonLat, bearingDeg: number, meters: number): LonLat {
  const d = meters / R;
  const b = bearingDeg * rad;
  const φ1 = lat * rad;
  const λ1 = lon * rad;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(d) + Math.cos(φ1) * Math.sin(d) * Math.cos(b));
  const λ2 = λ1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(φ1), Math.cos(d) - Math.sin(φ1) * Math.sin(φ2));
  return [((λ2 / rad + 540) % 360) - 180, φ2 / rad];
}

/** Azimut vrai de a vers b, en degrés [0, 360). */
export function bearing([lon1, lat1]: LonLat, [lon2, lat2]: LonLat): number {
  const φ1 = lat1 * rad;
  const φ2 = lat2 * rad;
  const Δλ = (lon2 - lon1) * rad;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

export function distance([lon1, lat1]: LonLat, [lon2, lat2]: LonLat): number {
  const dφ = (lat2 - lat1) * rad;
  const dλ = (lon2 - lon1) * rad;
  const h = Math.sin(dφ / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dλ / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Cercle approché par un polygone (MapLibre ne dessine pas de cercle géographique). */
export function circlePolygon(center: LonLat, radius: number, steps = 64): LonLat[] {
  const ring: LonLat[] = [];
  for (let i = 0; i < steps; i++) ring.push(destination(center, (i * 360) / steps, radius));
  ring.push(ring[0]!);
  return ring;
}

/**
 * Pointe de flèche à l'extrémité d'une ligne : un triangle proportionné à la
 * flèche (une flèche d'axe sur 5 km a une pointe visible au dézoom).
 */
export function arrowHead(line: readonly LonLat[]): LonLat[] | null {
  if (line.length < 2) return null;
  const tip = line[line.length - 1]!;
  const prev = line[line.length - 2]!;
  let total = 0;
  for (let i = 1; i < line.length; i++) total += distance(line[i - 1]!, line[i]!);
  const len = Math.max(Math.min(distance(prev, tip) * 0.4, total * 0.12), 4);
  const back = bearing(tip, prev);
  return [tip, destination(tip, back - 25, len), destination(tip, back + 25, len), tip];
}

/** Rectangle aligné nord-sud à partir de deux coins opposés. */
export function rectangle(a: LonLat, b: LonLat): LonLat[] {
  return [a, [b[0], a[1]], b, [a[0], b[1]], a];
}

/** Point d'ancrage d'une étiquette : milieu d'une ligne, centre d'une zone. */
export function anchorOf(coords: readonly LonLat[]): LonLat {
  if (coords.length === 0) return [0, 0];
  const pts = coords.length > 1 && coords[0]![0] === coords.at(-1)![0] && coords[0]![1] === coords.at(-1)![1] ? coords.slice(0, -1) : coords;
  if (pts.length === 2 || coords === pts) return pts[Math.floor((pts.length - 1) / 2)]!;
  const sum = pts.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]] as LonLat, [0, 0] as LonLat);
  return [sum[0] / pts.length, sum[1] / pts.length];
}

export function translate(coords: readonly LonLat[], dLon: number, dLat: number): LonLat[] {
  return coords.map(([lon, lat]) => [lon + dLon, lat + dLat]);
}

/** Millièmes OTAN (6400 au tour). */
export const toMils = (deg: number) => Math.round((deg * 6400) / 360) % 6400;

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`;
}
