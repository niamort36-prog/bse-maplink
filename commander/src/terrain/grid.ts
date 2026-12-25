import { lonLatToWorld, metersPerPixel, worldToLonLat, type HeightGrid } from '@bse/shared';
import type { LonLat } from '@web/objects/geometry';
import { ZOOM, type TerrainData } from './source';

/* Le terrain en cases de 3 à 5 m, alignées sur les tuiles de relief. Pur : une donnée donne toujours la même grille. */

export const OPEN = 0;
export const FOREST = 1;
/** Haie, bosquet bas, lande : cache un homme, pas un bâtiment. */
export const HEDGE = 2;
export const BUILDING = 3;
export const WATER = 4;
export const ROAD = 5;
export const PATH = 6;

const FOREST_M = 12;
const HEDGE_M = 3;
const DEFAULT_BUILDING_M = 5;
/** Rayon du voisinage auquel l'altitude est comparée. */
const RELIEF_RADIUS_M = 150;

export type Landform = 'sommet' | 'crête' | 'vallon' | 'versant' | 'plateau' | 'plat';

/** Distance de chaque case à la plus proche case qui remplit `is`, en mètres (approchée à quelques pour cent). */
function distanceField(width: number, height: number, cell: number, is: (i: number) => boolean): Float32Array {
  const d = new Float32Array(width * height).fill(1e6);
  for (let i = 0; i < d.length; i++) if (is(i)) d[i] = 0;
  const D = Math.SQRT2;
  const relax = (i: number, j: number, w: number) => {
    if (d[j]! + w < d[i]!) d[i] = d[j]! + w;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (x) relax(i, i - 1, 1);
      if (y) relax(i, i - width, 1);
      if (x && y) relax(i, i - width - 1, D);
      if (y && x < width - 1) relax(i, i - width + 1, D);
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      if (x < width - 1) relax(i, i + 1, 1);
      if (y < height - 1) relax(i, i + width, 1);
      if (x < width - 1 && y < height - 1) relax(i, i + width + 1, D);
      if (y < height - 1 && x) relax(i, i + width - 1, D);
    }
  }
  for (let i = 0; i < d.length; i++) d[i]! *= cell;
  return d;
}

export class Grid {
  readonly width: number;
  readonly height: number;
  /** Côté d'une case, en mètres. */
  readonly cell: number;
  readonly cover: Uint8Array;
  /** Rang du bâtiment posé sur chaque case, ou -1. */
  readonly owner: Int32Array;
  readonly surface: HeightGrid;
  /** Altitude au-dessus de la moyenne des environs. */
  readonly relative: Float32Array;
  /** Distances en mètres : au couvert (bois ou haie), à la sortie du bois, à la route, à toute voie, au bâtiment. */
  readonly toCover: Float32Array;
  readonly toOpen: Float32Array;
  readonly toRoad: Float32Array;
  readonly toWay: Float32Array;
  readonly toBuilding: Float32Array;
  /** Du milieu d'un terrain nu à tout ce qui n'en est pas. */
  readonly toEdge: Float32Array;

  constructor(readonly data: TerrainData) {
    const { width, height, dm } = data.heights;
    this.width = width;
    this.height = height;
    this.cell = metersPerPixel((data.bbox[1] + data.bbox[3]) / 2, ZOOM);
    this.cover = new Uint8Array(width * height);
    this.owner = new Int32Array(width * height).fill(-1);
    const heights = Float32Array.from(dm, (v) => v / 10);
    const obstacles = new Float32Array(width * height);
    this.surface = { width, height, heights, cell: this.cell, obstacles };

    // Ordre voulu : ce qui est peint après l'emporte (une route traverse le bois, un bâtiment est posé dessus).
    for (const v of data.vegetation) {
      const forest = /for[eê]t|bois|peupleraie/i.test(v.kind);
      this.polygon(v.rings, (i) => (this.cover[i] = forest ? FOREST : HEDGE));
    }
    for (const h of data.hedges) this.stroke(h.line, h.width, (i) => this.cover[i] === OPEN && (this.cover[i] = HEDGE));
    for (const w of data.water) this.polygon(w.rings, (i) => (this.cover[i] = WATER));
    // Un chemin ne coupe pas la vue ni le couvert d'un bois, mais on n'y poste personne.
    for (const r of data.roads) this.stroke(r.line, r.width + 1, (i) => (this.cover[i] = isRoad(r.kind) ? ROAD : this.cover[i] === ROAD ? ROAD : PATH));
    for (let i = 0; i < obstacles.length; i++) obstacles[i] = this.cover[i] === FOREST ? FOREST_M : this.cover[i] === HEDGE ? HEDGE_M : 0;
    data.buildings.forEach((b, n) => {
      this.polygon([b.ring], (i) => {
        this.cover[i] = BUILDING;
        this.owner[i] = n;
        obstacles[i] = b.height || DEFAULT_BUILDING_M;
      });
    });

    const field = (is: (c: number) => boolean) => distanceField(width, height, this.cell, (i) => is(this.cover[i]!));
    this.toCover = field((c) => c === FOREST || c === HEDGE);
    this.toOpen = field((c) => c !== FOREST);
    this.toRoad = field((c) => c === ROAD);
    this.toWay = field((c) => c === ROAD || c === PATH);
    this.toBuilding = field((c) => c === BUILDING);
    this.toEdge = field((c) => c !== OPEN);
    this.relative = this.relativeHeights(heights);
  }

  index([lon, lat]: LonLat): number | null {
    const [wx, wy] = lonLatToWorld(lon, lat, ZOOM);
    const x = Math.floor(wx) - this.data.heights.x0;
    const y = Math.floor(wy) - this.data.heights.y0;
    return x >= 0 && y >= 0 && x < this.width && y < this.height ? y * this.width + x : null;
  }
  point(i: number): LonLat {
    return worldToLonLat(this.data.heights.x0 + (i % this.width) + 0.5, this.data.heights.y0 + Math.floor(i / this.width) + 0.5, ZOOM);
  }
  altitude(i: number): number {
    return this.surface.heights[i]!;
  }

  /** Pente en degrés, et direction vers laquelle elle descend. Mesurée sur 20 m environ : le relief n'est pas plus fin. */
  slope(i: number): { deg: number; aspect: number } {
    const k = Math.max(1, Math.round(10 / this.cell));
    const x = i % this.width;
    const y = Math.floor(i / this.width);
    const h = (cx: number, cy: number) => this.surface.heights[Math.min(this.height - 1, Math.max(0, cy)) * this.width + Math.min(this.width - 1, Math.max(0, cx))]!;
    const dx = (h(x + k, y) - h(x - k, y)) / (2 * k * this.cell);
    const dy = (h(x, y + k) - h(x, y - k)) / (2 * k * this.cell);
    return { deg: (Math.atan(Math.hypot(dx, dy)) * 180) / Math.PI, aspect: ((Math.atan2(-dx, dy) * 180) / Math.PI + 360) % 360 };
  }

  landform(i: number): Landform {
    const rel = this.relative[i]!;
    const { deg } = this.slope(i);
    if (rel > 8 && deg < 8) return 'sommet';
    if (rel > 4) return 'crête';
    if (rel < -4) return 'vallon';
    if (deg > 5) return 'versant';
    return rel > 1.5 ? 'plateau' : 'plat';
  }

  /** Case la plus proche où ce champ vaut zéro, en suivant sa pente. */
  nearest(field: Float32Array, from: number): number {
    let i = from;
    while (field[i]! > 0) {
      const x = i % this.width;
      let best = i;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy * this.width + dx;
          if (x + dx >= 0 && x + dx < this.width && j >= 0 && j < field.length && field[j]! < field[best]!) best = j;
        }
      }
      if (best === i) break;
      i = best;
    }
    return i;
  }

  /** Un homme peut s'y tenir sans danger connu : ni eau, ni route, ni bâtiment, ni pente trop forte. */
  standable(i: number, maxSlope: number): boolean {
    const c = this.cover[i]!;
    return c !== WATER && c !== ROAD && c !== PATH && c !== BUILDING && this.slope(i).deg <= maxSlope;
  }

  /** Peint chaque case dont le milieu est dans le contour. */
  polygon(rings: readonly LonLat[][], paint: (i: number) => void): void {
    const pts = rings.map((r) => r.map(([lon, lat]) => {
      const [x, y] = lonLatToWorld(lon, lat, ZOOM);
      return [x - this.data.heights.x0, y - this.data.heights.y0] as const;
    }));
    let top = Infinity;
    let bottom = -Infinity;
    for (const [, y] of pts[0] ?? []) {
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
    let painted = false;
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(this.height, Math.ceil(bottom)); y++) {
      const cuts: number[] = [];
      for (const ring of pts) {
        for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
          const [xa, ya] = ring[a]!;
          const [xb, yb] = ring[b]!;
          if (ya > y + 0.5 !== yb > y + 0.5) cuts.push(xa + ((y + 0.5 - ya) * (xb - xa)) / (yb - ya));
        }
      }
      cuts.sort((a, b) => a - b);
      for (let c = 0; c + 1 < cuts.length; c += 2) {
        for (let x = Math.max(0, Math.ceil(cuts[c]! - 0.5)); x < Math.min(this.width, cuts[c + 1]! - 0.5); x++) {
          paint(y * this.width + x);
          painted = true;
        }
      }
    }
    // Plus petit qu'une case (cabane) : il compte quand même.
    const [x, y] = pts[0]?.[0] ?? [-1, -1];
    if (!painted && x >= 0 && y >= 0 && x < this.width && y < this.height) paint(Math.floor(y) * this.width + Math.floor(x));
  }

  private stroke(line: readonly LonLat[], widthM: number, paint: (i: number) => void): void {
    const r = Math.max(0.5, widthM / 2 / this.cell);
    const pts = line.map(([lon, lat]) => {
      const [x, y] = lonLatToWorld(lon, lat, ZOOM);
      return [x - this.data.heights.x0, y - this.data.heights.y0] as const;
    });
    for (let s = 1; s < pts.length; s++) {
      const [xa, ya] = pts[s - 1]!;
      const [xb, yb] = pts[s]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(xb - xa, yb - ya) * 2));
      for (let k = 0; k <= steps; k++) {
        const x = xa + ((xb - xa) * k) / steps;
        const y = ya + ((yb - ya) * k) / steps;
        for (let cy = Math.floor(y - r); cy <= y + r; cy++) {
          for (let cx = Math.floor(x - r); cx <= x + r; cx++) {
            if (cx >= 0 && cy >= 0 && cx < this.width && cy < this.height && Math.hypot(cx + 0.5 - x, cy + 0.5 - y) <= r + 0.5) paint(cy * this.width + cx);
          }
        }
      }
    }
  }

  private relativeHeights(h: Float32Array): Float32Array {
    const { width: w, height: n } = this;
    const sum = new Float64Array((w + 1) * (n + 1));
    for (let y = 0; y < n; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = h[y * w + x]! + sum[y * (w + 1) + x + 1]! + sum[(y + 1) * (w + 1) + x]! - sum[y * (w + 1) + x]!;
    const r = Math.round(RELIEF_RADIUS_M / this.cell);
    const out = new Float32Array(w * n);
    for (let y = 0; y < n; y++) {
      const [y0, y1] = [Math.max(0, y - r), Math.min(n, y + r + 1)];
      for (let x = 0; x < w; x++) {
        const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
        const mean = (sum[y1 * (w + 1) + x1]! - sum[y0 * (w + 1) + x1]! - sum[y1 * (w + 1) + x0]! + sum[y0 * (w + 1) + x0]!) / ((y1 - y0) * (x1 - x0));
        out[y * w + x] = h[y * w + x]! - mean;
      }
    }
    return out;
  }
}

/** Route où passent des voitures, par opposition aux chemins et sentiers. */
export const isRoad = (kind: string) => !/chemin|sentier|escalier|piste cyclable/i.test(kind);
