import type { Zone } from '@bse/shared';
import { circlePolygon, type LonLat } from '../objects/geometry';
import { contour } from './front';

/*
 * Front rattaché à une zone (D143) : chaque point de la zone revient au camp du point tenu le plus proche ; la ligne
 * s'arrête aux bords de la zone et chaque camp a sa surface à remplir. Pur (la grille d'une zone est gardée en mémoire).
 */

type XY = [number, number];
export type Seeds = ReadonlyArray<{ p: LonLat; w: number }>;
export interface ZoneFront {
  /** Bord de chaque camp face aux autres (à deux camps : la même ligne, dans les deux listes). */
  lines: LonLat[][][];
  /** Pour chaque ligne de `lines`, le camp d'en face : un bord se coupe là où le voisin change (D152). */
  facing: number[][];
  /** Surface de chaque camp (MultiPolygon). */
  areas: LonLat[][][][];
}
type ZoneShapeOf = Pick<Zone, 'geometry' | 'style'>;

const GRID = 96;

/** Contour d'une zone fermée (cercle, polygone, rectangle) ; null pour une ligne. */
export function zoneRing(z: ZoneShapeOf): LonLat[] | null {
  const g = z.geometry;
  if (g.type === 'Point') return circlePolygon(g.coordinates as LonLat, z.style.radius ?? 10);
  return g.type === 'Polygon' ? (g.coordinates[0] as LonLat[]) : null;
}

interface Grid {
  toGrid: (p: LonLat) => XY;
  toLonLat: (p: XY) => LonLat;
  /** Mètres par case. */
  step: number;
  /** Contour en cases, sans le point de fermeture. */
  ring: XY[];
  /** Distance signée au contour à chaque nœud, en cases (négative dedans). */
  sd: number[][];
}

const segDist = ([x, y]: XY, [ax, ay]: XY, [bx, by]: XY) => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
};
const insideRing = ([x, y]: XY, ring: readonly XY[]) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const signedDist = (p: XY, ring: readonly XY[]) => {
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) d = Math.min(d, segDist(p, ring[j]!, ring[i]!));
  return insideRing(p, ring) ? -d : d;
};
const area = (r: readonly XY[]) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0)) / 2;

/** Le front glisse image par image : la grille d'une zone ne se recalcule que si la zone change. */
const grids = new WeakMap<ZoneShapeOf, Grid | null>();
function gridOf(z: ZoneShapeOf): Grid | null {
  const known = grids.get(z);
  if (known !== undefined) return known;
  const closed = zoneRing(z);
  let grid: Grid | null = null;
  if (closed && closed.length >= 4) {
    const pts = closed.slice(0, -1);
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    const west = Math.min(...lons);
    const south = Math.min(...lats);
    const kx = 111_320 * Math.cos((((south + Math.max(...lats)) / 2) * Math.PI) / 180);
    const ky = 110_540;
    const w = (Math.max(...lons) - west) * kx;
    const h = (Math.max(...lats) - south) * ky;
    // Deux cases de marge : le bord de la grille est toujours dehors, donc chaque surface se referme.
    const step = Math.max(w, h, 1) / (GRID - 4);
    const toGrid = (p: LonLat): XY => [((p[0] - west) * kx) / step + 2, ((p[1] - south) * ky) / step + 2];
    const ring = pts.map(toGrid);
    grid = {
      toGrid,
      toLonLat: ([x, y]) => [west + ((x - 2) * step) / kx, south + ((y - 2) * step) / ky],
      step,
      ring,
      sd: Array.from({ length: GRID + 1 }, (_, j) => Array.from({ length: GRID + 1 }, (_, i) => signedDist([i, j], ring))),
    };
  }
  grids.set(z, grid);
  return grid;
}

/** Ajoute à un contour les points exacts que la grille arrondit : coins de la zone, bouts de la ligne de front. */
function snap(ring: XY[], points: readonly XY[]): XY[] {
  const out = ring.slice();
  for (const p of points) {
    let best = 1.5;
    let at = -1;
    for (let i = 0; i < out.length; i++) {
      const d = segDist(p, out[i]!, out[(i + 1) % out.length]!);
      if (d < best) {
        best = d;
        at = i;
      }
    }
    if (at >= 0) out.splice(at + 1, 0, p);
  }
  return out;
}

/** Parties d'une ligne qui sont dans la zone, coupées pile sur son bord. */
function clip(line: readonly XY[], ring: readonly XY[]): XY[][] {
  const out: XY[][] = [];
  let cur: XY[] = [];
  const edge = (from: XY, to: XY): XY => {
    let [a, b] = [from, to];
    for (let k = 0; k < 12; k++) {
      const m: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (insideRing(m, ring)) a = m;
      else b = m;
    }
    return a;
  };
  line.forEach((p, i) => {
    const prev = line[i - 1];
    if (insideRing(p, ring)) {
      if (prev && !cur.length) cur.push(edge(p, prev));
      cur.push(p);
    } else if (prev && cur.length) {
      out.push([...cur, edge(prev, p)]);
      cur = [];
    }
  });
  if (cur.length) out.push(cur);
  return out.filter((l) => l.length > 1);
}

/** Range des contours en polygones : un contour dans un autre est un trou. */
function nest(rings: XY[][]): XY[][][] {
  const sorted = rings.filter((r) => r.length >= 3).sort((a, b) => area(b) - area(a));
  const polys: XY[][][] = [];
  sorted.forEach((r, i) => {
    const around = sorted.slice(0, i).filter((o) => insideRing(r[0]!, o));
    const parent = around.length % 2 ? polys.find((p) => p[0] === around.at(-1)) : undefined;
    if (parent) parent.push(r);
    else polys.push([r]);
  });
  return polys;
}

/** Partage d'une zone entre des camps (points pondérés, comme `frontBetween`). Un seul camp présent : toute la zone est à lui. Null si la zone n'est pas une surface. */
export function zoneFront(zone: ZoneShapeOf, camps: readonly Seeds[]): ZoneFront | null {
  const grid = gridOf(zone);
  if (!grid) return null;
  const { ring, sd, toGrid, toLonLat } = grid;
  const out: ZoneFront = { lines: camps.map(() => []), facing: camps.map(() => []), areas: camps.map(() => []) };
  const seeds = camps.map((c) => c.map((s) => ({ p: toGrid(s.p), w: s.w })));
  const present = seeds.flatMap((s, k) => (s.length ? [k] : []));
  const close = (r: readonly XY[]) => [...r, r[0]!].map(toLonLat);
  if (present.length === 0) return out;
  if (present.length === 1) {
    out.areas[present[0]!] = [[close(ring)]];
    return out;
  }

  // Ondulation légère, à l'échelle du terrain : le même décalage pour tous les camps, leurs bords coïncident.
  const all = seeds.flat().map((s) => s.p);
  const spread = (axis: 0 | 1) => Math.max(...all.map((p) => p[axis])) - Math.min(...all.map((p) => p[axis]));
  const span = Math.min(GRID, Math.max(spread(0), spread(1), 200 / grid.step));
  const amp = span * 0.02;
  const own = (x: number, y: number) => {
    const wx = x + amp * (Math.sin(y / (span * 0.09) + 0.4) + 0.6 * Math.sin((x - y) / (span * 0.05)));
    const wy = y + amp * Math.sin(x / (span * 0.11) + 1.3);
    return seeds.map((camp) => camp.reduce((d, s) => Math.min(d, Math.hypot(wx - s.p[0], wy - s.p[1]) * s.w), Infinity));
  };
  /** Négatif chez le camp `k`, positif chez les autres. */
  const lead = (d: readonly number[], k: number) => d[k]! - present.reduce((m, o) => (o === k ? m : Math.min(m, d[o]!)), Infinity);
  const dist = Array.from({ length: GRID + 1 }, (_, j) => Array.from({ length: GRID + 1 }, (_, i) => own(i, j)));

  for (const k of present) {
    const f = dist.map((row) => row.map((d) => lead(d, k)));
    const lines = contour(GRID, (i, j) => f[j]![i]!).flatMap((l) => clip(l, ring));
    for (const l of lines) {
      let start = 0;
      const rivals = l.slice(1).map((p, i) => {
        const d = own((p[0] + l[i]![0]) / 2, (p[1] + l[i]![1]) / 2);
        return present.filter((o) => o !== k).reduce((m, o) => (d[o]! < d[m]! ? o : m));
      });
      rivals.forEach((r, i) => {
        if (r === rivals[i + 1]) return;
        out.lines[k]!.push(l.slice(start, i + 2).map(toLonLat));
        out.facing[k]!.push(r);
        start = i + 1;
      });
    }
    // Surface : dans la zone ET chez ce camp ; le bord est la première des deux limites rencontrée.
    const rings = contour(GRID, (i, j) => f[j]![i]!, (i, j) => sd[j]![i]!).map((r) => r.slice(0, -1));
    const exact = [...ring.filter((p) => lead(own(p[0], p[1]), k) < 0), ...lines.flatMap((l) => [l[0]!, l.at(-1)!])];
    out.areas[k] = nest(rings.map((r) => snap(r, exact))).map((poly) => poly.map(close));
  }
  return out;
}
