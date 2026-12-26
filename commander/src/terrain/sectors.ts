import type { LonLat } from '@web/objects/geometry';
import { BUILDING, FOREST, HEDGE, PATH, ROAD, type Grid } from './grid';
import { describeSpot, settingAt } from './places';

/* Toute la zone permise en carrés, avec le meilleur point de chacun : de quoi décider où l'on n'est pas encore allé. Pur. */

export interface Sector {
  id: string;
  /** Point à tenir : praticable, couvert et haut si possible. */
  at: LonLat;
  sizeM: number;
  text: string;
}
const MIN_SIZE_M = 150;
const MAX_SIZE_M = 400;
const PER_SIDE = 4;
/** En dessous, le carré est presque tout entier interdit. */
const MIN_SHARE = 0.25;
const WALL_M = 10;

export function findSectors(grid: Grid, mask: Uint8Array, maxSlope: number, landmark: (p: LonLat) => string | null): Sector[] {
  const { width, height, cell } = grid;
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const [x, y] = [i % width, Math.floor(i / width)];
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  if (x1 < 0) return [];
  const span = Math.max(x1 - x0, y1 - y0) + 1;
  const side = Math.ceil(Math.min(MAX_SIZE_M, Math.max(MIN_SIZE_M, (span * cell) / PER_SIDE)) / cell);
  // Loin des bords du carré : sinon quatre voisins choisissent la même butte.
  const rim = Math.floor(side / 6);
  const out: Sector[] = [];
  for (let sy = y0; sy <= y1; sy += side) {
    for (let sx = x0; sx <= x1; sx += side) {
      let [all, allowed, wood, ways] = [0, 0, 0, 0];
      const houses = new Set<number>();
      let best: { i: number; score: number } | null = null;
      for (let y = sy; y < Math.min(height, sy + side); y += 2) {
        for (let x = sx; x < Math.min(width, sx + side); x += 2) {
          const i = y * width + x;
          all++;
          if (!mask[i]) continue;
          allowed++;
          const c = grid.cover[i]!;
          if (c === FOREST) wood++;
          if (c === ROAD || c === PATH) ways++;
          if (c === BUILDING) houses.add(grid.owner[i]!);
          if (x < sx + rim || x >= sx + side - rim || y < sy + rim || y >= sy + side - rim) continue;
          if (mask[i] !== 1 || grid.toBuilding[i]! < WALL_M || !grid.standable(i, maxSlope)) continue;
          const hidden = c === FOREST || c === HEDGE || grid.toCover[i]! <= 12;
          const score = Math.min(1, Math.max(-1, grid.relative[i]! / 10)) + (hidden ? 1 : grid.toCover[i]! <= 40 ? 0.4 : 0);
          if (!best || score > best.score) best = { i, score };
        }
      }
      // `all` ne compte pas ce qui sort de la grille : un carré de bord reste jugé sur ce qu'il a.
      if (!best || allowed / all < MIN_SHARE) continue;
      const at = grid.point(best.i);
      const share = Math.round((wood / allowed) * 10) * 10;
      out.push({
        id: `secteur:${sx + grid.data.heights.x0},${sy + grid.data.heights.y0},${side}`,
        at,
        sizeM: Math.round(side * cell),
        text: [landmark(at), `${settingAt(grid, best.i)}, ${describeSpot(grid, at)}`, grid.data.reliefOnly ? '' : `boisé à ${share} %`, houses.size ? `${houses.size} bâtiment${houses.size > 1 ? 's' : ''}` : '', ways ? 'route ou chemin' : ''].filter(Boolean).join(', '),
      });
    }
  }
  return out;
}
