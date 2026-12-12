/*
 * Quadrillage de zone (D58) : l'orga pose un rectangle et choisit la taille
 * d'un carré en mètres. Colonnes repérées par des lettres (A, B… Z, AA…) de
 * l'ouest vers l'est, lignes par des chiffres (1, 2…) du nord vers le sud :
 * un carré se nomme « C4 ». Calcul pur, partagé par la carte, le serveur
 * (validation) et les tests.
 */

type LonLat = [number, number];

export const GRID_SIZE_MIN = 10;
export const GRID_SIZE_MAX = 5000;
/** Au-delà, la carte deviendrait illisible (et le dessin lourd). */
export const GRID_MAX_CELLS = 60;

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LON_EQUATOR = 111_320;

/** 0 → A, 25 → Z, 26 → AA, 27 → AB… */
export function gridLetters(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export type GridLayout = {
  west: number;
  north: number;
  /** Largeur d'une colonne et hauteur d'une ligne, en degrés. */
  dLon: number;
  dLat: number;
  cols: number;
  rows: number;
};

/**
 * Grille posée sur l'emprise d'un rectangle : origine au coin nord-ouest,
 * carrés entiers (la dernière colonne et la dernière ligne débordent un peu
 * du tracé plutôt que d'être tronquées).
 */
export function gridLayout(ring: readonly LonLat[], size: number): GridLayout {
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const west = Math.min(...lons);
  const east = Math.max(...lons);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const midLat = ((north + south) / 2) * (Math.PI / 180);
  const dLat = size / M_PER_DEG_LAT;
  const dLon = size / (M_PER_DEG_LON_EQUATOR * Math.cos(midLat));
  // Petite tolérance : un tracé de 300 m pile pour des carrés de 100 m donne 3 colonnes, pas 4.
  const cols = Math.max(1, Math.ceil((east - west) / dLon - 1e-6));
  const rows = Math.max(1, Math.ceil((north - south) / dLat - 1e-6));
  return { west, north, dLon, dLat, cols, rows };
}

/** Pourquoi ce quadrillage est refusé, ou null s'il est valable. */
export function gridProblem(ring: readonly LonLat[] | null, size: number | null): string | null {
  if (!ring) return 'Un quadrillage se trace avec un rectangle.';
  if (size === null || !(size >= GRID_SIZE_MIN && size <= GRID_SIZE_MAX)) return `Taille d'un carré : entre ${GRID_SIZE_MIN} et ${GRID_SIZE_MAX} m.`;
  const g = gridLayout(ring, size);
  if (g.cols > GRID_MAX_CELLS || g.rows > GRID_MAX_CELLS) return `Trop de carrés (${g.cols} × ${g.rows}, ${GRID_MAX_CELLS} au plus par côté) : agrandissez les carrés.`;
  return null;
}

/** Nom du carré qui contient le point, ou null hors du quadrillage. */
export function gridCellAt(g: GridLayout, lon: number, lat: number): string | null {
  const col = Math.floor((lon - g.west) / g.dLon);
  const row = Math.floor((g.north - lat) / g.dLat);
  if (col < 0 || row < 0 || col >= g.cols || row >= g.rows) return null;
  return `${gridLetters(col)}${row + 1}`;
}

export type GridLabel = { text: string; at: LonLat; side: 'top' | 'bottom' | 'left' | 'right' };

/** Lignes du quadrillage (bords compris) et repères : lettres en haut et en bas, chiffres à gauche et à droite. */
export function gridGeometry(g: GridLayout): { lines: LonLat[][]; labels: GridLabel[] } {
  const east = g.west + g.cols * g.dLon;
  const south = g.north - g.rows * g.dLat;
  const lines: LonLat[][] = [];
  for (let c = 0; c <= g.cols; c++) {
    const lon = g.west + c * g.dLon;
    lines.push([[lon, g.north], [lon, south]]);
  }
  for (let r = 0; r <= g.rows; r++) {
    const lat = g.north - r * g.dLat;
    lines.push([[g.west, lat], [east, lat]]);
  }
  const labels: GridLabel[] = [];
  for (let c = 0; c < g.cols; c++) {
    const lon = g.west + (c + 0.5) * g.dLon;
    const text = gridLetters(c);
    labels.push({ text, at: [lon, g.north], side: 'top' }, { text, at: [lon, south], side: 'bottom' });
  }
  for (let r = 0; r < g.rows; r++) {
    const lat = g.north - (r + 0.5) * g.dLat;
    const text = String(r + 1);
    labels.push({ text, at: [g.west, lat], side: 'left' }, { text, at: [east, lat], side: 'right' });
  }
  return { lines, labels };
}
