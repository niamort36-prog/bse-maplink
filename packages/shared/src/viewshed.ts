/*
 * Ligne de vue (D86) : ce qui se voit depuis un point selon le relief. Calcul
 * local à l'appareil (comme les autres outils, D38), sur le modèle de terrain
 * déjà utilisé pour la 3D (tuiles terrarium, zoom 15). Terrain nu : ni arbres
 * ni bâtiments, sauf si on les fournit (`obstacles`). Pur et testé ; le chargement des tuiles est dans useLineOfSight.
 */

/** Altitude d'un pixel terrarium, en mètres. */
export const terrariumHeight = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

/** Mètres par pixel de tuile 256 px au zoom `z`, à la latitude donnée. */
export const metersPerPixel = (lat: number, z: number) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;

/** Coordonnées « pixel monde » Web Mercator (tuiles 256 px) au zoom `z`. */
export function lonLatToWorld(lon: number, lat: number, z: number): [number, number] {
  const size = 256 * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
}

export function worldToLonLat(x: number, y: number, z: number): [number, number] {
  const size = 256 * 2 ** z;
  const n = Math.PI - (2 * Math.PI * y) / size;
  return [(x / size) * 360 - 180, (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))];
}

export interface HeightGrid {
  width: number;
  height: number;
  /** Altitudes, ligne par ligne (y croissant vers le sud). */
  heights: Float32Array;
  /** Taille d'une cellule, en mètres. */
  cell: number;
  /** Hauteur de ce qui cache la vue sur chaque cellule (bâtiment, arbres), en plus du sol. Observateur et cible restent au sol. */
  obstacles?: Float32Array;
}

/** Visibilité de chaque cellule : 0 hors rayon, 1 cachée, 2 visible. */
export const HIDDEN = 1;
export const VISIBLE = 2;

/**
 * Lancer de rayons depuis l'observateur vers chaque cellule du bord du carré
 * de rayon `radius` cellules. Le long d'un rayon, une cellule est visible si la
 * pente vers sa cible (altitude + `targetH`) dépasse la plus forte pente de
 * terrain rencontrée avant elle. Courbure de la Terre et réfraction comprises.
 */
export function viewshed(grid: HeightGrid, ox: number, oy: number, radius: number, observerH: number, targetH: number): Uint8Array {
  const { width, height, heights, cell, obstacles } = grid;
  const out = new Uint8Array(width * height);
  const at = (x: number, y: number) => heights[y * width + x]!;
  const eye = at(ox, oy) + observerH;
  out[oy * width + ox] = VISIBLE;
  /** Abaissement apparent dû à la courbure (coefficient de réfraction 0,13). */
  const drop = (d: number) => ((1 - 0.13) * d * d) / (2 * 6_371_000);
  const r2 = radius * radius;

  const cast = (tx: number, ty: number) => {
    const dx = tx - ox;
    const dy = ty - oy;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    if (steps === 0) return;
    let maxSlope = -Infinity;
    for (let i = 1; i <= steps; i++) {
      const x = Math.round(ox + (dx * i) / steps);
      const y = Math.round(oy + (dy * i) / steps);
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const ddx = x - ox;
      const ddy = y - oy;
      if (ddx * ddx + ddy * ddy > r2) return;
      const d = Math.sqrt(ddx * ddx + ddy * ddy) * cell;
      const ground = at(x, y) - drop(d);
      const slopeTarget = (ground + targetH - eye) / d;
      const idx = y * width + x;
      if (slopeTarget >= maxSlope) out[idx] = VISIBLE;
      else if (out[idx] !== VISIBLE) out[idx] = HIDDEN;
      const slopeGround = (ground + (obstacles ? obstacles[idx]! : 0) - eye) / d;
      if (slopeGround > maxSlope) maxSlope = slopeGround;
    }
  };
  const x0 = ox - radius;
  const x1 = ox + radius;
  const y0 = oy - radius;
  const y1 = oy + radius;
  for (let x = x0; x <= x1; x++) {
    cast(x, y0);
    cast(x, y1);
  }
  for (let y = y0 + 1; y < y1; y++) {
    cast(x0, y);
    cast(x1, y);
  }
  return out;
}

/** Part visible du disque, de 0 à 1. */
export function visibleShare(v: Uint8Array): number {
  let seen = 0;
  let total = 0;
  for (const c of v) {
    if (c === 0) continue;
    total++;
    if (c === VISIBLE) seen++;
  }
  return total ? seen / total : 0;
}
