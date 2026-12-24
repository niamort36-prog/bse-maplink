import { forward as mgrsForward } from 'mgrs';

/*
 * Coordonnées (§4.2) : lat/long, MGRS, UTM. Conversion UTM maison (série de
 * Krüger, précision sub-métrique dans une zone) pour tracer la grille ; le
 * libellé MGRS vient de la librairie `mgrs`. Pur et testé.
 */

/** latlon : degrés décimaux ; dmm : degrés minutes ; dms : degrés minutes secondes (D74). */
export type CoordFormat = 'latlon' | 'dmm' | 'dms' | 'mgrs' | 'utm';
export const COORD_FORMATS: CoordFormat[] = ['latlon', 'dmm', 'dms', 'mgrs', 'utm'];

const a = 6378137;
const f = 1 / 298.257223563;
const k0 = 0.9996;
const e2 = f * (2 - f);
const ep2 = e2 / (1 - e2);
const rad = Math.PI / 180;

export interface Utm {
  zone: number;
  north: boolean;
  easting: number;
  northing: number;
}

export const zoneOf = (lon: number) => Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
const centralMeridian = (zone: number) => (zone - 1) * 6 - 180 + 3;

/** Latitude → longueur de l'arc de méridien. */
function meridianArc(phi: number): number {
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  return a * ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi - ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) + ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) - ((35 * e6) / 3072) * Math.sin(6 * phi));
}

/** Projette dans une zone donnée (on peut forcer la zone, utile pour tracer une grille au bord). */
export function toUtm(lon: number, lat: number, forcedZone?: number): Utm {
  const zone = forcedZone ?? zoneOf(lon);
  const phi = lat * rad;
  const dl = (lon - centralMeridian(zone)) * rad;
  const n = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const t = Math.tan(phi) ** 2;
  const c = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * dl;
  const m = meridianArc(phi);
  const easting = k0 * n * (A + ((1 - t + c) * A ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * ep2) * A ** 5) / 120) + 500000;
  let northing = k0 * (m + n * Math.tan(phi) * (A * A / 2 + ((5 - t + 9 * c + 4 * c * c) * A ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * ep2) * A ** 6) / 720));
  if (lat < 0) northing += 10_000_000;
  return { zone, north: lat >= 0, easting, northing };
}

export function fromUtm({ zone, north, easting, northing }: Utm): [number, number] {
  const x = easting - 500000;
  const y = north ? northing : northing - 10_000_000;
  const m = y / k0;
  const mu = m / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 * e1) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const n1 = a / Math.sqrt(1 - e2 * Math.sin(phi1) ** 2);
  const t1 = Math.tan(phi1) ** 2;
  const c1 = ep2 * Math.cos(phi1) ** 2;
  const r1 = (a * (1 - e2)) / (1 - e2 * Math.sin(phi1) ** 2) ** 1.5;
  const d = x / (n1 * k0);
  const lat = phi1 - ((n1 * Math.tan(phi1)) / r1) * (d * d / 2 - ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * d ** 4) / 24 + ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * d ** 6) / 720);
  const lon = (d - ((1 + 2 * t1 + c1) * d ** 3) / 6 + ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * d ** 5) / 120) / Math.cos(phi1);
  return [centralMeridian(zone) + lon / rad, lat / rad];
}

const BANDS = 'CDEFGHJKLMNPQRSTUVWXX';
export const bandOf = (lat: number) => BANDS[Math.min(20, Math.max(0, Math.floor((lat + 80) / 8)))]!;

/** « 31T DN 12345 67890 » : lisible au talkie (groupes séparés). */
export function formatMgrs(lon: number, lat: number, digits = 5): string {
  if (lat < -80 || lat > 84) return '—';
  const raw = mgrsForward([lon, lat], digits);
  const m = /^(\d{1,2}[A-Z])([A-Z]{2})(\d*)$/.exec(raw);
  if (!m) return raw;
  const nums = m[3]!;
  const h = nums.length / 2;
  return `${m[1]} ${m[2]} ${nums.slice(0, h)} ${nums.slice(h)}`;
}

export function formatUtm(lon: number, lat: number): string {
  const u = toUtm(lon, lat);
  return `${u.zone}${bandOf(lat)} ${Math.round(u.easting)}E ${Math.round(u.northing)}N`;
}

export function formatLatLon(lon: number, lat: number): string {
  return `${Math.abs(lat).toFixed(5)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(5)}°${lon >= 0 ? 'E' : 'W'}`;
}

/** Un angle en degrés, minutes (et secondes) : « 47°04.866' » ou « 47°04'51.96" ». */
function sexagesimal(v: number, seconds: boolean): string {
  const abs = Math.abs(v);
  let deg = Math.floor(abs);
  if (!seconds) {
    // Arrondi d'abord, pour ne jamais écrire « 60.000' ».
    let min = Math.round((abs - deg) * 60 * 1000) / 1000;
    if (min >= 60) { deg += 1; min = 0; }
    return `${deg}°${min.toFixed(3).padStart(6, '0')}'`;
  }
  const total = Math.round(abs * 3600 * 100) / 100;
  deg = Math.floor(total / 3600);
  const min = Math.floor((total - deg * 3600) / 60);
  const sec = total - deg * 3600 - min * 60;
  return `${deg}°${String(min).padStart(2, '0')}'${sec.toFixed(2).padStart(5, '0')}"`;
}

export function formatDegreesMinutes(lon: number, lat: number, seconds: boolean): string {
  return `${sexagesimal(lat, seconds)}${lat >= 0 ? 'N' : 'S'} ${sexagesimal(lon, seconds)}${lon >= 0 ? 'E' : 'W'}`;
}

export function formatCoords(lon: number, lat: number, format: CoordFormat): string {
  if (format === 'dmm') return formatDegreesMinutes(lon, lat, false);
  if (format === 'dms') return formatDegreesMinutes(lon, lat, true);
  if (format === 'mgrs') return formatMgrs(lon, lat);
  if (format === 'utm') return formatUtm(lon, lat);
  return formatLatLon(lon, lat);
}

/* ---------- Grille MGRS (§4.2) ---------- */

export interface GridLine {
  coordinates: Array<[number, number]>;
  /** Kilomètres affichés (2 chiffres : « 12 » pour 512 000 m) ou degrés, à l'extrémité de la ligne. */
  label: string;
  axis: 'easting' | 'northing';
  /** Abscisse ou ordonnée UTM de la ligne, en mètres (en degrés pour `degreeGrid`). */
  value: number;
}

/** Pas de la grille selon le zoom : 1 km de près, 10 km de loin, rien au-delà. */
export function gridSpacing(zoom: number): number | null {
  if (zoom >= 12) return 1000;
  if (zoom >= 9) return 10_000;
  return null;
}

/** Grille en degrés décimaux (D132) : pas rond (1, 2 ou 5), des méridiens à 90 px au moins l'un de l'autre. */
export function degreeGrid(bounds: { west: number; south: number; east: number; north: number }, zoom: number): GridLine[] {
  const min = (90 * 360) / (512 * 2 ** zoom);
  const power = Math.floor(Math.log10(min));
  // Multiples entiers divisés à la fin : pas de 1.3900000000000001.
  const unit = 10 ** -power;
  const k = [1, 2, 5, 10].find((n) => n / unit >= min) ?? 10;
  const digits = Math.max(0, k === 10 ? -power - 1 : -power);
  const values = (from: number, to: number) => {
    const out: number[] = [];
    for (let i = Math.ceil((from * unit) / k); i <= Math.floor((to * unit) / k); i++) out.push((i * k) / unit);
    return out;
  };
  const text = (v: number, plus: string, minus: string) => `${Math.abs(v).toFixed(digits)}°${v < 0 ? minus : plus}`;
  const { west, south, east, north } = bounds;
  return [
    ...values(west, east).map((v): GridLine => ({ coordinates: [[v, south], [v, north]], label: text(v, 'E', 'W'), axis: 'easting', value: v })),
    ...values(south, north).map((v): GridLine => ({ coordinates: [[west, v], [east, v]], label: text(v, 'N', 'S'), axis: 'northing', value: v })),
  ];
}

/**
 * Lignes de la grille UTM/MGRS (les mêmes que MGRS : les carrés de 100 km
 * tombent sur les multiples de 100 000 m) pour une emprise. Chaque zone est
 * tracée dans ses limites de longitude.
 */
export function mgrsGrid(bounds: { west: number; south: number; east: number; north: number }, spacing: number, maxLines = 120): GridLine[] {
  const lines: GridLine[] = [];
  const steps = 24;
  const south = Math.max(bounds.south, -80);
  const north = Math.min(bounds.north, 84);
  if (south >= north) return lines;
  for (let zone = zoneOf(bounds.west); zone <= zoneOf(bounds.east); zone++) {
    const zw = Math.max(bounds.west, centralMeridian(zone) - 3);
    const ze = Math.min(bounds.east, centralMeridian(zone) + 3);
    if (zw >= ze) continue;
    const corners = [toUtm(zw, south, zone), toUtm(ze, south, zone), toUtm(zw, north, zone), toUtm(ze, north, zone), toUtm((zw + ze) / 2, south, zone), toUtm((zw + ze) / 2, north, zone)];
    const hemisphereNorth = (south + north) / 2 >= 0;
    const eMin = Math.floor(Math.min(...corners.map((c) => c.easting)) / spacing) * spacing;
    const eMax = Math.ceil(Math.max(...corners.map((c) => c.easting)) / spacing) * spacing;
    const nMin = Math.floor(Math.min(...corners.map((c) => c.northing)) / spacing) * spacing;
    const nMax = Math.ceil(Math.max(...corners.map((c) => c.northing)) / spacing) * spacing;
    if ((eMax - eMin) / spacing + (nMax - nMin) / spacing > maxLines) continue;
    const inside = ([lon]: [number, number]) => lon >= zw - 1e-9 && lon <= ze + 1e-9;
    const label = (v: number) => String(Math.round(v / 1000) % 100).padStart(2, '0');
    for (let e = eMin; e <= eMax; e += spacing) {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= steps; i++) pts.push(fromUtm({ zone, north: hemisphereNorth, easting: e, northing: nMin + ((nMax - nMin) * i) / steps }));
      const kept = pts.filter(inside);
      if (kept.length >= 2) lines.push({ coordinates: kept, label: label(e), axis: 'easting', value: e });
    }
    for (let n = nMin; n <= nMax; n += spacing) {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= steps; i++) pts.push(fromUtm({ zone, north: hemisphereNorth, easting: eMin + ((eMax - eMin) * i) / steps, northing: n }));
      const kept = pts.filter(inside);
      if (kept.length >= 2) lines.push({ coordinates: kept, label: label(n), axis: 'northing', value: n });
    }
  }
  return lines;
}
