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

/** Tout ce qui est à `radius` de la ligne a–b : la traînée d'un nuage poussé par le vent (D171). */
export function capsulePolygon(a: LonLat, b: LonLat, radius: number, steps = 24): LonLat[] {
  const axis = bearing(a, b);
  const ring: LonLat[] = [];
  for (let i = 0; i <= steps; i++) ring.push(destination(b, axis - 90 + (i * 180) / steps, radius));
  for (let i = 0; i <= steps; i++) ring.push(destination(a, axis + 90 + (i * 180) / steps, radius));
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
  let total = 0;
  for (let i = 1; i < line.length; i++) total += distance(line[i - 1]!, line[i]!);
  const full = total * 0.12;
  // Tracé à main levée : le dernier segment est minuscule, la pointe s'oriente sur le bout du tracé.
  let from = line.length - 2;
  while (from > 0 && distance(line[from]!, tip) < full) from--;
  const prev = line[from]!;
  const len = Math.max(from < line.length - 2 ? full : Math.min(distance(prev, tip) * 0.4, full), 4);
  const back = bearing(tip, prev);
  return [tip, destination(tip, back - 25, len), destination(tip, back + 25, len), tip];
}

/**
 * Flèche « axe d'effort » : deux traits parallèles qui suivent le tracé et se
 * referment en une pointe en contour, l'arrière restant ouvert. Rend une ligne
 * (le contour) ; largeur proportionnée à la longueur de la flèche.
 */
export function axisArrow(line: readonly LonLat[]): LonLat[] | null {
  if (line.length < 2) return null;
  const [lon0, lat0] = line[0]!;
  // Plan local en mètres : suffisant à l'échelle d'un terrain.
  const kx = Math.cos(lat0 * rad) * 111_320;
  const ky = 110_540;
  const raw = line.map(([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky] as [number, number]);
  const pts = raw.filter((p, i) => i === 0 || Math.hypot(p[0] - raw[i - 1]![0], p[1] - raw[i - 1]![1]) > 0.01);
  if (pts.length < 2) return null;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  const half = Math.max(total * 0.035, 2);
  const headLen = Math.min(half * 3.2, total * 0.6);
  const headHalf = half * 2.4;

  // Corps : le tracé raccourci de la longueur de la pointe.
  const body = pts.map((p) => [...p] as [number, number]);
  let rest = headLen;
  while (body.length >= 2) {
    const a = body[body.length - 2]!;
    const b = body[body.length - 1]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > rest) {
      const t = (d - rest) / d;
      body[body.length - 1] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      break;
    }
    rest -= d;
    body.pop();
  }
  if (body.length < 2) body.unshift(pts[0]!);
  const tip = pts[pts.length - 1]!;
  const base = body[body.length - 1]!;
  const unit = (x: number, y: number): [number, number] => {
    const n = Math.hypot(x, y) || 1;
    return [x / n, y / n];
  };
  const normalOf = (a: [number, number], b: [number, number]) => {
    const [dx, dy] = unit(b[0] - a[0], b[1] - a[1]);
    return [-dy, dx] as [number, number];
  };
  const headNormal = normalOf(base, tip);
  // Décalage de chaque point du corps, à onglet aux coudes (borné pour les virages serrés).
  const offsets = body.map((p, i) => {
    if (i === body.length - 1) return headNormal;
    const n1 = i > 0 ? normalOf(body[i - 1]!, p) : null;
    const n2 = normalOf(p, body[i + 1]!);
    if (!n1) return n2;
    const m = unit(n1[0] + n2[0], n1[1] + n2[1]);
    const scale = 1 / Math.max(m[0] * n2[0] + m[1] * n2[1], 0.4);
    return [m[0] * scale, m[1] * scale] as [number, number];
  });
  const at = (p: [number, number], n: [number, number], d: number): [number, number] => [p[0] + n[0] * d, p[1] + n[1] * d];
  const left = body.map((p, i) => at(p, offsets[i]!, half));
  const right = body.map((p, i) => at(p, offsets[i]!, -half));
  const outline = [...left, at(base, headNormal, headHalf), tip, at(base, headNormal, -headHalf), ...right.reverse()];
  return outline.map(([x, y]) => [lon0 + x / kx, lat0 + y / ky] as LonLat);
}

/** Allège un tracé à main levée (Douglas-Peucker) : retire les points à moins de `tolerance` pixels du trait. */
export function simplify<T extends { x: number; y: number }>(pts: readonly T[], tolerance: number): T[] {
  if (pts.length < 3) return [...pts];
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len2 = dx * dx + dy * dy;
  let far = 0;
  let max = 0;
  pts.forEach((p, i) => {
    const t = len2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    const d = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    if (d > max) [max, far] = [d, i];
  });
  if (max <= tolerance) return [a, b];
  return [...simplify(pts.slice(0, far + 1), tolerance).slice(0, -1), ...simplify(pts.slice(far), tolerance)];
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

/** Unités d'affichage des distances, au choix de chaque appareil (D74). */
export type DistanceUnit = 'metric' | 'imperial' | 'yards';
export const DISTANCE_UNITS: DistanceUnit[] = ['metric', 'imperial', 'yards'];
/** Azimuts en degrés, en millièmes OTAN, ou les deux (D74). */
export type AngleUnit = 'both' | 'deg' | 'mils';
export const ANGLE_UNITS: AngleUnit[] = ['both', 'deg', 'mils'];

const MILE = 1609.344;

/** Distance lisible : m / km, pieds / miles ou yards / miles. */
export function formatDistance(m: number, unit: DistanceUnit = 'metric'): string {
  if (unit === 'metric') return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`;
  // Petite distance dans l'unité courte, au-delà d'un dixième de mile en miles.
  if (m < MILE / 10) return unit === 'imperial' ? `${Math.round(m / 0.3048)} ft` : `${Math.round(m / 0.9144)} yd`;
  const mi = m / MILE;
  return `${mi.toFixed(mi < 10 ? 2 : 1)} mi`;
}

/** Azimut lisible : « 316° · 5618 ‰ », « 316° » ou « 5618 ‰ ». */
/** Point cardinal le plus proche (huit directions), écrit comme sur la rose de la boussole. */
export const cardinal = (deg: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;

export function formatBearing(deg: number, unit: AngleUnit = 'both'): string {
  const d = `${Math.round(deg) % 360}°`;
  const mils = `${String(toMils(deg)).padStart(4, '0')} ‰`;
  return unit === 'deg' ? d : unit === 'mils' ? mils : `${d} · ${mils}`;
}
