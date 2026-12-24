import { bandOf, fromUtm, mgrsGrid, toUtm, zoneOf, type CoordFormat } from '../tools/coords';

/*
 * Carte imprimée (D127) : découpage en feuilles et quadrillage, en millimètres de papier. Pur et testé.
 * Toutes les feuilles d'un même tirage partagent une projection : posées bord à bord, elles se raccordent.
 */

export const PAPERS = { A4: [210, 297], A3: [297, 420] } as const;
export type Paper = keyof typeof PAPERS;
export type Orientation = 'portrait' | 'landscape';
export const SCALES = [2500, 5000, 10_000, 15_000, 20_000, 25_000, 30_000, 40_000, 50_000] as const;
/** Feuilles au plus dans un sens : au-delà, on ne propose que le milieu de l'écran. */
const MAX_SIDE = 6;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Layout {
  w: number;
  h: number;
  /** La carte ; autour, les coordonnées ; dessous, le cartouche. */
  frame: Box;
  footer: Box;
}
const MARGIN = 7;
const LABELS = 5;
const FOOTER = 32;

export function layoutOf(paper: Paper, orientation: Orientation): Layout {
  const [short, long] = PAPERS[paper];
  const [w, h] = orientation === 'portrait' ? [short, long] : [long, short];
  const side = MARGIN + LABELS;
  return {
    w,
    h,
    frame: { x: side, y: side, w: w - 2 * side, h: h - side - LABELS - FOOTER - MARGIN },
    footer: { x: MARGIN, y: h - MARGIN - FOOTER, w: w - 2 * MARGIN, h: FOOTER },
  };
}

type LonLat = [number, number];
const CIRCUMFERENCE = 40_075_016.686;
const rad = Math.PI / 180;
const mercY = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2)) / (2 * Math.PI);
const latOf = (y: number) => (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) / rad;

/** Papier centré sur un point : x vers l'est, y vers le sud, en millimètres. L'échelle est exacte à la latitude `lat0`. */
export function planeAt(center: LonLat, lat0: number, scale: number) {
  const world = (CIRCUMFERENCE * Math.cos(lat0 * rad) * 1000) / scale;
  const cy = mercY(center[1]);
  return {
    toMm: (lon: number, lat: number): LonLat => [((lon - center[0]) / 360) * world, (mercY(lat) - cy) * world],
    toLonLat: (x: number, y: number): LonLat => [center[0] + (x / world) * 360, latOf(cy + y / world)],
  };
}

/** Zoom MapLibre qui donne cette échelle sur une carte de `pxPerMm` pixels CSS par millimètre. */
export const zoomFor = (lat0: number, scale: number, pxPerMm: number) => Math.log2((CIRCUMFERENCE * Math.cos(lat0 * rad) * 1000 * pxPerMm) / scale / 512);

export interface View {
  center: LonLat;
  /** Terrain visible à l'écran, en mètres. */
  width: number;
  height: number;
}
export interface Sheet {
  /** « A1 » : lettre de colonne, numéro de rangée. */
  name: string;
  col: number;
  row: number;
  center: LonLat;
}

/** Échelle de départ : la plus précise qui met tout l'écran sur une feuille. */
export const scaleFitting = (view: View, frame: Box) => SCALES.find((s) => (view.width * 1000) / s <= frame.w * 1.02 && (view.height * 1000) / s <= frame.h * 1.02) ?? SCALES[SCALES.length - 1]!;

/** Feuilles qui couvrent l'écran à cette échelle, rangée par rangée. `clipped` : l'écran déborde du découpage. */
export function sheetsFor(view: View, scale: number, frame: Box): { cols: number; rows: number; clipped: boolean; sheets: Sheet[] } {
  const count = (meters: number, mm: number) => Math.max(1, Math.ceil((meters * 1000) / scale / mm - 0.02));
  const [wantCols, wantRows] = [count(view.width, frame.w), count(view.height, frame.h)];
  const [cols, rows] = [Math.min(MAX_SIDE, wantCols), Math.min(MAX_SIDE, wantRows)];
  const plane = planeAt(view.center, view.center[1], scale);
  const sheets: Sheet[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      sheets.push({ name: `${String.fromCharCode(65 + col)}${row + 1}`, col, row, center: plane.toLonLat((col - (cols - 1) / 2) * frame.w, (row - (rows - 1) / 2) * frame.h) });
    }
  }
  return { cols, rows, clipped: wantCols > cols || wantRows > rows, sheets };
}

/* ---------- Quadrillage et coordonnées des bords ---------- */

export interface GridOnPaper {
  /** Pas du quadrillage, à écrire dans le cartouche. */
  step: string;
  /** Lignes en millimètres, depuis le coin haut gauche du cadre. */
  lines: LonLat[][];
  labels: Array<{ side: 'top' | 'bottom' | 'left' | 'right'; at: number; text: string }>;
}

const MIN_GAP = 25;
/** Pas possibles, par format : mètres, degrés, minutes ou secondes. */
const STEPS: Record<CoordFormat, { unit: number; steps: number[] }> = {
  mgrs: { unit: 1, steps: [100, 1000, 10_000] },
  utm: { unit: 1, steps: [100, 200, 500, 1000, 2000, 5000, 10_000] },
  latlon: { unit: 1, steps: [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1] },
  dmm: { unit: 60, steps: [0.1, 0.2, 0.5, 1, 2, 5, 10] },
  dms: { unit: 3600, steps: [5, 10, 15, 30, 60, 120, 300, 600] },
};

function angleText(value: number, format: CoordFormat, axis: 'lon' | 'lat'): string {
  const hemi = axis === 'lat' ? (value < 0 ? 'S' : 'N') : value < 0 ? 'W' : 'E';
  const { unit } = STEPS[format];
  const abs = Math.abs(value);
  if (format === 'latlon') return `${abs.toFixed(3)}°${hemi}`;
  const total = Math.round(abs * unit * 10) / 10;
  const deg = Math.floor(total / unit);
  const rest = total - deg * unit;
  if (format === 'dmm') return `${deg}°${rest.toFixed(1).padStart(4, '0')}'${hemi}`;
  return `${deg}°${String(Math.floor(rest / 60)).padStart(2, '0')}'${String(Math.round(rest % 60)).padStart(2, '0')}"${hemi}`;
}

function stepText(step: number, format: CoordFormat): string {
  if (format === 'mgrs' || format === 'utm') return step >= 1000 ? `${step / 1000} km` : `${step} m`;
  if (format === 'latlon') return `${step}°`;
  if (format === 'dmm') return `${step}'`;
  return step >= 60 ? `${step / 60}'` : `${step}"`;
}

/** Quadrillage d'une feuille dans le format de coordonnées choisi. */
export function paperGrid(center: LonLat, lat0: number, scale: number, frame: Pick<Box, 'w' | 'h'>, format: CoordFormat): GridOnPaper {
  const plane = planeAt(center, lat0, scale);
  const local = (lon: number, lat: number): LonLat => {
    const [x, y] = plane.toMm(lon, lat);
    return [x + frame.w / 2, y + frame.h / 2];
  };
  const [west, north] = plane.toLonLat(-frame.w / 2, -frame.h / 2);
  const [east, south] = plane.toLonLat(frame.w / 2, frame.h / 2);
  const { unit, steps } = STEPS[format];
  const metric = format === 'mgrs' || format === 'utm';
  const metersPer = metric ? 1 : (CIRCUMFERENCE / 360 / unit) * Math.cos(lat0 * rad);
  const step = steps.find((s) => (s * metersPer * 1000) / scale >= MIN_GAP) ?? steps[steps.length - 1]!;

  const drawn: Array<{ points: LonLat[]; vertical: boolean; text: string }> = [];
  if (metric) {
    // Emprise élargie : les lignes de mgrsGrid s'arrêtent au dernier point intérieur, avant le bord.
    const [dx, dy] = [(east - west) / 10, (north - south) / 10];
    for (const l of mgrsGrid({ west: west - dx, south: south - dy, east: east + dx, north: north + dy }, step)) {
      const text = format === 'utm' ? String(l.value).replace(/(\d)(?=(\d{3})+$)/g, '$1 ') : step < 1000 ? String(Math.round(l.value / 100) % 1000).padStart(3, '0') : l.label;
      drawn.push({ points: l.coordinates.map(([lon, lat]) => local(lon, lat)), vertical: l.axis === 'easting', text });
    }
  } else {
    const each = (min: number, max: number, use: (v: number) => void) => {
      for (let k = Math.ceil((min * unit) / step); k <= Math.floor((max * unit) / step); k++) use((k * step) / unit);
    };
    each(west, east, (v) => drawn.push({ points: [local(v, north), local(v, south)], vertical: true, text: angleText(v, format, 'lon') }));
    each(south, north, (v) => drawn.push({ points: [local(west, v), local(east, v)], vertical: false, text: angleText(v, format, 'lat') }));
  }

  const labels: GridOnPaper['labels'] = [];
  for (const { points, vertical, text } of drawn) {
    // Où la ligne coupe les deux bords : axe 1 (y) pour une verticale, axe 0 (x) sinon.
    const along = vertical ? 1 : 0;
    const max = vertical ? frame.w : frame.h;
    for (const [side, edge] of vertical ? ([['top', 0], ['bottom', frame.h]] as const) : ([['left', 0], ['right', frame.w]] as const)) {
      for (let i = 1; i < points.length; i++) {
        const [p, q] = [points[i - 1]!, points[i]!];
        const span = q[along] - p[along];
        const k = span === 0 ? -1 : (edge - p[along]) / span;
        if (k < -1e-6 || k > 1 + 1e-6) continue;
        const at = p[1 - along]! + (q[1 - along]! - p[1 - along]!) * k;
        // Près d'un coin, un texte long toucherait celui de l'autre bord : la ligne reste, sans son chiffre.
        const spill = Math.max(0, text.length * 0.9 - 4);
        if (at >= spill && at <= max - spill) labels.push({ side, at, text });
        break;
      }
    }
  }
  return { step: stepText(step, format), lines: drawn.map((d) => d.points), labels };
}

/** Écart entre le nord du quadrillage UTM et le nord géographique, en degrés (+ vers l'est). */
export function convergence(lon: number, lat: number): number {
  const u = toUtm(lon, lat);
  const [lon2, lat2] = fromUtm({ ...u, northing: u.northing + 100 });
  return Math.atan2((lon2 - lon) * Math.cos(lat * rad), lat2 - lat) / rad;
}

/** Zone et bande UTM : « 31T », à lire avec les chiffres du quadrillage. */
export const utmZone = (lon: number, lat: number) => `${zoneOf(lon)}${bandOf(lat)}`;
