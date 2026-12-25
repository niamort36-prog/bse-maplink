import { bearing, distance, type LonLat } from '@web/objects/geometry';
import { BUILDING, FOREST, HEDGE, isRoad, ROAD, WATER, type Grid } from './grid';
import type { Building, Named } from './source';

/* Ce qu'est chaque endroit : règles simples sur les bâtiments, la végétation et le relief. Pur et testé. */

export type PlaceKind =
  | 'ville' | 'village' | 'hameau' | 'ferme' | 'ferme probable' | 'zone industrielle' | 'bâtiment isolé' | 'forêt' | 'bosquet' | 'champ ouvert' | 'hauteur' | 'carrefour' | 'croisement de chemins'
  | 'lieu-dit' | 'équipement' | 'bâtiment ouvert';

export interface Place {
  /** Stable d'une analyse à l'autre : garde la même référence L. */
  id: string;
  kind: PlaceKind;
  name: string;
  at: LonLat;
  /** Bâtiments du groupe (identifiants IGN). */
  buildings: string[];
  /** Utilité, pour ne garder que les meilleurs. */
  weight: number;
}

/** Écart au plus entre deux bâtiments d'un même groupe. */
const CLUSTER_M = 60;
const NAME_M = 200;

export const centerOf = (b: Pick<Building, 'ring'>): LonLat => {
  const n = b.ring.length - 1 || 1;
  return [b.ring.slice(0, n).reduce((s, p) => s + p[0], 0) / n, b.ring.slice(0, n).reduce((s, p) => s + p[1], 0) / n];
};

function areaM2(ring: readonly LonLat[]): number {
  const k = Math.cos((ring[0]![1] * Math.PI) / 180) * 111_320 * 110_540;
  let s = 0;
  for (let i = 1; i < ring.length; i++) s += (ring[i - 1]![0] - ring[0]![0]) * (ring[i]![1] - ring[0]![1]) - (ring[i]![0] - ring[0]![0]) * (ring[i - 1]![1] - ring[0]![1]);
  return Math.abs(s / 2) * k;
}

export function clusters(buildings: readonly Building[]): Building[][] {
  const pts = buildings.map(centerOf);
  const dLat = CLUSTER_M / 110_540;
  const dLon = dLat / Math.cos(((pts[0]?.[1] ?? 45) * Math.PI) / 180);
  const cells = new Map<string, number[]>();
  const cellOf = (p: LonLat) => [Math.floor(p[0] / dLon), Math.floor(p[1] / dLat)] as const;
  pts.forEach((p, i) => {
    const key = cellOf(p).join();
    cells.set(key, [...(cells.get(key) ?? []), i]);
  });
  const seen = new Set<number>();
  const out: Building[][] = [];
  for (let start = 0; start < pts.length; start++) {
    if (seen.has(start)) continue;
    seen.add(start);
    const group = [start];
    for (let g = 0; g < group.length; g++) {
      const p = pts[group[g]!]!;
      const [cx, cy] = cellOf(p);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
            if (seen.has(j) || distance(p, pts[j]!) > CLUSTER_M) continue;
            seen.add(j);
            group.push(j);
          }
        }
      }
    }
    out.push(group.map((i) => buildings[i]!));
  }
  return out;
}

/** Part du sol bâtie à moins de 200 m. */
function builtShare(grid: Grid, center: LonLat): number {
  const i = grid.index(center);
  if (i === null) return 0;
  const r = Math.round(200 / grid.cell);
  const [x, y] = [i % grid.width, Math.floor(i / grid.width)];
  let built = 0;
  let total = 0;
  for (let cy = Math.max(0, y - r); cy <= Math.min(grid.height - 1, y + r); cy += 2) {
    for (let cx = Math.max(0, x - r); cx <= Math.min(grid.width - 1, x + r); cx += 2) {
      total++;
      if (grid.cover[cy * grid.width + cx] === BUILDING) built++;
    }
  }
  return built / total;
}

const uses = (b: Building, re: RegExp) => b.uses.some((u) => re.test(u));
/** Hangar au sens de l'IGN : « Industriel, agricole ou commercial », sans dire lequel. */
const isShed = (b: Building) => /agricole|serre|silo/i.test(b.nature) && !uses(b, /industriel|commercial/i);

export function classify(group: readonly Building[], grid: Grid): PlaceKind {
  const center = middleOf(group);
  const share = builtShare(grid, center);
  if ((group.length >= 40 && share >= 0.22) || group.length >= 1500) return 'ville';
  const areas = group.map((b) => areaM2(b.ring));
  const total = areas.reduce((a, b) => a + b, 0);
  const business = group.reduce((s, b, i) => s + (uses(b, /industriel|commercial/i) || isShed(b) ? areas[i]! : 0), 0);
  if (total > 3000 && business / total > 0.6 && group.some((b) => uses(b, /industriel|commercial/i))) return 'zone industrielle';
  if (group.length > 30) return 'village';
  if (group.length <= 15) {
    if (group.some((b) => uses(b, /agricole/i))) return 'ferme';
    // L'IGN dit rarement « Agricole » : un hangar, ou un grand bâtiment sans usage connu près d'un autre, en est un indice.
    if (group.some((b, i) => (isShed(b) && areas[i]! > 120) || (group.length > 1 && !uses(b, /résidentiel|annexe|commercial|industriel|sportif|religieux/i) && areas[i]! > 300))) return 'ferme probable';
  }
  return group.length <= 2 ? 'bâtiment isolé' : 'hameau';
}

const middleOf = (group: readonly Building[]): LonLat => {
  const pts = group.map(centerOf);
  const mean: LonLat = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  // Le bâtiment le plus au centre : le milieu d'un hameau en croissant tombe parfois dans l'étang.
  return pts.reduce((a, b) => (distance(a, mean) <= distance(b, mean) ? a : b));
};

/** Sommets d'un champ de valeurs, espacés : les milieux des plus grands bois, champs ou hauteurs. */
function peaks(grid: Grid, field: Float32Array, min: number, spacing: number, keep: (i: number) => boolean): number[] {
  const found: number[] = [];
  for (let y = 2; y < grid.height; y += 4) {
    for (let x = 2; x < grid.width; x += 4) {
      const i = y * grid.width + x;
      if (field[i]! >= min && keep(i)) found.push(i);
    }
  }
  found.sort((a, b) => field[b]! - field[a]!);
  const out: number[] = [];
  const gap = spacing / grid.cell;
  for (const i of found) {
    if (out.length >= 80) break;
    if (out.every((j) => Math.hypot((i % grid.width) - (j % grid.width), Math.floor(i / grid.width) - Math.floor(j / grid.width)) >= gap)) out.push(i);
  }
  return out;
}

const key = (p: LonLat) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;

/** Milieu où l'on se tient, en un mot. */
export function settingAt(grid: Grid, i: number): string {
  const c = grid.cover[i]!;
  if (c === FOREST) return grid.toOpen[i]! <= 15 ? 'lisière' : 'sous bois';
  if (c === HEDGE) return 'haie ou lande';
  if (c === BUILDING) return 'bâtiment';
  if (c === WATER) return 'eau';
  if (c === ROAD) return 'route';
  return grid.toCover[i]! <= 12 ? 'bord de couvert' : grid.toEdge[i]! >= 40 ? 'champ ouvert' : 'terrain ouvert';
}

/** Tous les endroits du terrain, sans choix ni camp : neutre, calculé une fois. */
export function findPlaces(grid: Grid): Place[] {
  const { data } = grid;
  const out: Place[] = [];
  const used = new Set<Named>();
  const nameNear = (p: LonLat, re: RegExp): string => {
    const near = data.names.filter((n) => re.test(n.kind) && !used.has(n)).map((n) => ({ n, d: distance(p, n.at) })).filter((x) => x.d <= NAME_M).sort((a, b) => a.d - b.d)[0];
    if (!near) return '';
    used.add(near.n);
    return near.n.name;
  };
  const weights: Partial<Record<PlaceKind, number>> = { ville: 10, village: 10, 'zone industrielle': 9, ferme: 8, hameau: 8, 'ferme probable': 7, 'bâtiment isolé': 4 };
  // Le plus gros groupe prend le nom du lieu : deux « Vergnes » côte à côte tromperaient tout le monde.
  for (const group of clusters(data.buildings).sort((a, b) => b.length - a.length)) {
    const at = middleOf(group);
    const kind = classify(group, grid);
    const name = nameNear(at, /habité$|quartier|ruine|château|grange|moulin/i);
    const ids = group.map((b) => b.id).sort();
    out.push({ id: `bati:${ids[0]!}`, kind, name, at, buildings: ids, weight: weights[kind]! + (name ? 2 : 0) });
  }
  for (const n of data.names) {
    if (used.has(n)) continue;
    const habitat = /habité$|quartier/i.test(n.kind) && !/non habité/i.test(n.kind);
    const equipment = !habitat && !/lieu-dit/i.test(n.kind);
    if (habitat && out.some((p) => p.buildings.length && distance(p.at, n.at) < 2 * NAME_M)) continue;
    out.push({ id: `nom:${n.name}:${key(n.at)}`, kind: equipment ? 'équipement' : 'lieu-dit', name: n.name, at: n.at, buildings: [], weight: equipment ? 6 : 5 });
  }
  const spot = (kind: PlaceKind, i: number, weight: number) => {
    const at = grid.point(i);
    out.push({ id: `${kind}:${key(at)}`, kind, name: '', at, buildings: [], weight });
  };
  for (const i of peaks(grid, grid.toOpen, 12, 250, (c) => grid.cover[c] === FOREST)) spot(grid.toOpen[i]! >= 35 ? 'forêt' : 'bosquet', i, Math.min(6, 2 + grid.toOpen[i]! / 15));
  for (const i of peaks(grid, grid.toEdge, 45, 300, () => true)) spot('champ ouvert', i, Math.min(5, 1 + grid.toEdge[i]! / 30));
  for (const i of peaks(grid, grid.relative, 6, 250, (c) => grid.landform(c) === 'sommet')) spot('hauteur', i, Math.min(8, 3 + grid.relative[i]! / 4));

  // Un croisement : au moins trois bouts de voie au même point.
  const ends = new Map<string, { at: LonLat; ways: number; roads: number }>();
  for (const r of data.roads) {
    for (const at of [r.line[0]!, r.line.at(-1)!]) {
      const k = `${at[0].toFixed(5)},${at[1].toFixed(5)}`;
      const e = ends.get(k) ?? { at, ways: 0, roads: 0 };
      e.ways++;
      if (isRoad(r.kind)) e.roads++;
      ends.set(k, e);
    }
  }
  for (const e of ends.values()) if (e.ways >= 3) out.push({ id: `croix:${key(e.at)}`, kind: e.roads >= 2 ? 'carrefour' : 'croisement de chemins', name: '', at: e.at, buildings: [], weight: e.roads >= 3 ? 5 : 4 });
  return out;
}

/** Case convenable la plus proche, à 100 m au plus. */
export function nearestAllowed(grid: Grid, at: LonLat, allowed: (i: number) => boolean): number | null {
  const start = grid.index(at);
  if (start === null) return null;
  const [x, y] = [start % grid.width, Math.floor(start / grid.width)];
  let best: number | null = null;
  let bestD = 100 / grid.cell;
  const r = Math.ceil(bestD);
  for (let cy = Math.max(0, y - r); cy <= Math.min(grid.height - 1, y + r); cy++) {
    for (let cx = Math.max(0, x - r); cx <= Math.min(grid.width - 1, x + r); cx++) {
      const d = Math.hypot(cx - x, cy - y);
      if (d < bestD && allowed(cy * grid.width + cx)) {
        best = cy * grid.width + cx;
        bestD = d;
      }
    }
  }
  return best;
}

const MAX_PLACES = 25;
/** Au plus tant d'un même genre, pour ne pas lister vingt carrefours. */
const QUOTA: Partial<Record<PlaceKind, number>> = { village: 3, ville: 3, hameau: 5, ferme: 4, 'ferme probable': 3, 'zone industrielle': 3, 'bâtiment ouvert': 8, carrefour: 4, 'croisement de chemins': 3, forêt: 4, bosquet: 3, 'champ ouvert': 3, hauteur: 4, 'bâtiment isolé': 2, 'lieu-dit': 4, équipement: 3 };

/** Les lieux d'un camp : dans ses limites, 25 au plus, les plus utiles et bien répartis. Chacun est ramené là où un homme peut se tenir. */
export function choosePlaces(grid: Grid, all: readonly Place[], allowed: (i: number) => boolean): Place[] {
  const out: Place[] = [];
  const count = new Map<PlaceKind, number>();
  for (const p of [...all].sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1))) {
    if (out.length >= MAX_PLACES) break;
    if ((count.get(p.kind) ?? 0) >= (QUOTA[p.kind] ?? 10)) continue;
    // Un groupe de maisons à cheval sur la limite compte s'il a un coin accessible.
    const i = p.kind === 'bâtiment ouvert' ? grid.index(p.at) : nearestAllowed(grid, p.at, allowed);
    if (i === null) continue;
    const at = grid.point(i);
    const open = p.kind === 'bâtiment ouvert';
    if (out.some((o) => distance(o.at, at) < (open ? 5 : 60))) continue;
    count.set(p.kind, (count.get(p.kind) ?? 0) + 1);
    out.push({ ...p, at });
  }
  return out;
}

const CARDINALS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
export const cardinal = (deg: number) => CARDINALS[Math.round(deg / 45) % 8]!;
const signed = (m: number) => `${m > 0 ? '+' : '−'}${Math.abs(Math.round(m))} m`;

/** Relief et couvert d'un endroit, en quelques mots. */
export function describeSpot(grid: Grid, at: LonLat): string {
  const i = grid.index(at);
  if (i === null) return '';
  const rel = grid.relative[i]!;
  const { deg, aspect } = grid.slope(i);
  const form = grid.landform(i);
  const relief = {
    sommet: `sommet (${signed(rel)})`,
    crête: `en hauteur (${signed(rel)})`,
    vallon: `en contrebas (${signed(rel)})`,
    versant: `versant ${cardinal(aspect)}`,
    plateau: 'plateau',
    plat: 'terrain plat',
  }[form];
  const parts = [relief + (deg >= 15 ? `, pente raide ${Math.round(deg)}°` : '')];
  const d = grid.toCover[i]!;
  if (d > 12 && d < 250) parts.push(`couvert à ${Math.round(d / 10) * 10} m au ${cardinal(bearing(at, grid.point(grid.nearest(grid.toCover, i))))}`.replace(/au (est|ouest)$/, 'à l\'$1'));
  else if (d >= 250) parts.push('aucun couvert proche');
  return parts.join(', ');
}

export const placeTitle = (p: Pick<Place, 'kind' | 'name'>) => (p.name ? `${p.kind} « ${p.name} »` : p.kind);
