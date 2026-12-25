import { VISIBLE, viewshed, visibleShare } from '@bse/shared';
import { bearing, distance, type LonLat } from '@web/objects/geometry';
import type { Style } from '../profile';
import { BUILDING, FOREST, HEDGE, PATH, ROAD, WATER, type Grid } from './grid';
import { describeSpot, settingAt } from './places';

/*
 * Positions conseillées, notées par le code. L'IA ne fait que choisir. Les vues sont des estimations : arbres à
 * hauteur moyenne, relief à quelques mètres près. Pur : une situation donne toujours les mêmes positions.
 */

export type PositionKind = 'observation' | 'défense' | 'embuscade' | 'appui' | 'regroupement' | 'itinéraire couvert';

export interface Position {
  /** Stable tant que l'endroit et son rôle ne changent pas. */
  id: string;
  kind: PositionKind;
  at: LonLat;
  /** Référence du lieu visé. */
  target: string;
  facts: string[];
  /** Itinéraire : unité de départ, et rang de l'étape. */
  route?: { from: string; step: number; steps: number; lengthM: number; coveredShare: number };
}
export interface Spot {
  ref: string;
  at: LonLat;
}
export interface Situation {
  target: Spot;
  units: readonly Spot[];
  contacts: readonly Spot[];
  /** 0 interdit ou hors limites, 1 permis, 2 zone neutre ou de réapparition : on y passe, on n'y combat pas. */
  mask: Uint8Array;
  maxSlope: number;
  style: Style;
  standoffM: number;
  /** Tous les genres, pour répondre à une question sur ce lieu, ceux du style en tête : le modèle prend souvent le premier. */
  all: boolean;
  /** Genre demandé en toutes lettres : il passe avant les goûts du style. */
  first: PositionKind | null;
}

/** Ce que chaque style recherche : c'est ici que deux commandants ne choisissent pas les mêmes endroits. */
const TASTE: Record<Style, { cover: number; height: number; retreat: number; close: number; kinds: readonly PositionKind[] }> = {
  defensive: { cover: 1, height: 1.3, retreat: 0.8, close: 0.2, kinds: ['défense', 'défense', 'observation', 'appui'] },
  offensive: { cover: 0.6, height: 0.8, retreat: 0.2, close: 1, kinds: ['appui', 'appui', 'itinéraire couvert', 'observation'] },
  resistant: { cover: 1.5, height: 0.5, retreat: 1, close: 0, kinds: ['observation', 'embuscade', 'regroupement', 'défense'] },
  guerrilla: { cover: 1.2, height: 0.3, retreat: 1.6, close: 0.3, kinds: ['embuscade', 'embuscade', 'regroupement', 'itinéraire couvert'] },
};
const ALL_KINDS: readonly PositionKind[] = ['observation', 'défense', 'appui', 'embuscade', 'regroupement', 'itinéraire couvert'];

const REACH_M = 450;
const MAN_M = 1.7;
/** Écart entre deux positions proposées. */
const SPACING_M = 60;
/** Une maison est privée jusqu'à preuve du contraire : on ne poste personne contre son mur. */
const WALL_M = 6;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** 1 entre a et b, puis baisse sur `fade` mètres. */
const band = (d: number, a: number, b: number, fade: number) => (d < a ? clamp(1 - (a - d) / fade) : d > b ? clamp(1 - (d - b) / fade) : 1);

const view = (grid: Grid, from: number, radiusM: number) => viewshed(grid.surface, from % grid.width, Math.floor(from / grid.width), Math.round(radiusM / grid.cell), MAN_M, MAN_M);

interface Candidate {
  i: number;
  score: number;
}

export function findPositions(grid: Grid, s: Situation): Position[] {
  const center = grid.index(s.target.at);
  if (center === null) return [];
  const { width, height, cell } = grid;
  const xy = (i: number) => [i % width, Math.floor(i / width)] as const;
  const gap = (a: number, b: number) => Math.hypot((a % width) - (b % width), Math.floor(a / width) - Math.floor(b / width)) * cell;
  const seen = view(grid, center, REACH_M);
  const contacts = s.contacts.flatMap((c) => grid.index(c.at) ?? []);
  const threats = contacts.filter((c) => gap(c, center) > 30 && gap(c, center) < 1500).slice(0, 3).map((c) => view(grid, c, REACH_M));
  const units = s.units.flatMap((u) => grid.index(u.at) ?? []);
  const taste = TASTE[s.style];
  const kinds = s.all && s.first ? [s.first, ...ALL_KINDS.filter((k) => k !== s.first)] : s.all ? [...taste.kinds, ...ALL_KINDS.filter((k) => !taste.kinds.includes(k))] : taste.kinds;
  const wanted = new Set(kinds);
  const found = new Map<PositionKind, Candidate[]>();
  const add = (kind: PositionKind, i: number, score: number) => {
    if (!wanted.has(kind)) return;
    const list = found.get(kind) ?? [];
    list.push({ i, score });
    found.set(kind, list);
  };

  const [cx, cy] = xy(center);
  const r = Math.round(REACH_M / cell);
  for (let y = Math.max(0, cy - r); y <= Math.min(height - 1, cy + r); y += 3) {
    for (let x = Math.max(0, cx - r); x <= Math.min(width - 1, cx + r); x += 3) {
      const i = y * width + x;
      const d = Math.hypot(x - cx, y - cy) * cell;
      if (s.mask[i] !== 1 || d > REACH_M || grid.toBuilding[i]! < WALL_M || !grid.standable(i, s.maxSlope)) continue;
      const toContact = Math.min(Infinity, ...contacts.map((c) => gap(i, c)));
      if (toContact < s.standoffM) continue;
      const c = grid.cover[i]!;
      const hidden = c === FOREST || c === HEDGE;
      const conceal = hidden ? 1 : grid.toCover[i]! <= 12 ? 0.6 : grid.toCover[i]! <= 40 ? 0.2 : 0;
      const sees = seen[i] === VISIBLE;
      const exposed = threats.some((t) => t[i] === VISIBLE);
      const high = clamp((grid.altitude(i) - grid.altitude(center)) / 15);
      // Repli : à 40 m dans le dos, n'est-on plus vu ?
      const k = d ? 40 / cell / (d / cell) : 0;
      const [bx, by] = [Math.round(x + (x - cx) * k), Math.round(y + (y - cy) * k)];
      const back = bx >= 0 && by >= 0 && bx < width && by < height ? by * width + bx : i;
      const retreat = seen[back] !== VISIBLE && s.mask[back] ? 1 : 0;
      const near = units.length ? clamp(1 - Math.min(...units.map((u) => gap(i, u))) / 800) : 0;
      const base = taste.cover * conceal + taste.height * high + taste.retreat * retreat + taste.close * clamp(1 - d / 300) + 0.5 * near - (exposed ? 1.5 : 0);
      if (sees && d >= 70) add('observation', i, base + 1.5 * band(d, 120, 300, 80));
      if (sees && d >= 40 && d <= 220) add('appui', i, base + 1.5 * band(d, 60, 150, 60) + 0.5 * high);
      if (d <= 150 && (sees || d < 40)) add('défense', i, base + band(d, 15, 90, 60) + 0.5 * high);
      const way = grid.toWay[i]!;
      if (hidden && !exposed && way >= 10 && way <= 40 && d >= 50) add('embuscade', i, base + band(way, 12, 28, 15) + band(d, 80, 300, 100));
      if (!sees && !exposed && d >= 120 && toContact >= 1.5 * s.standoffM) add('regroupement', i, base + 1 - grid.slope(i).deg / 30 + band(d, 150, 350, 100) + (hidden ? 0.5 : 0));
    }
  }

  const taken: number[] = [];
  const out: Position[] = [];
  const spot = (i: number) => `${(i % width) + grid.data.heights.x0},${Math.floor(i / width) + grid.data.heights.y0}`;
  const facts = (i: number, kind: PositionKind, own: Uint8Array | null): string[] => {
    const at = grid.point(i);
    const list = [settingAt(grid, i), describeSpot(grid, at)];
    if (seen[i] === VISIBLE) list.push('vue dessus');
    if (own) list.push(...(visibleShare(own) > 0.45 ? ['vue large'] : visibleShare(own) < 0.15 ? ['vue courte'] : []), ...(kind === 'embuscade' ? [`voie à ${Math.round(grid.toWay[i]!)} m`] : []));
    list.push(`à ${Math.round(distance(at, s.target.at) / 10) * 10} m (azimut ${String(Math.round(bearing(at, s.target.at)) % 360).padStart(3, '0')}°)`);
    if (threats.some((t) => t[i] === VISIBLE)) list.push('visible d\'un contact connu');
    return list;
  };
  for (const kind of kinds) {
    if (kind === 'itinéraire couvert') continue;
    const list = (found.get(kind) ?? []).sort((a, b) => b.score - a.score || a.i - b.i);
    const finalists: Candidate[] = [];
    for (const c of list) {
      if (finalists.length >= 6) break;
      if ([...taken, ...finalists.map((f) => f.i)].every((t) => gap(t, c.i) >= SPACING_M)) finalists.push(c);
    }
    const checked = finalists
      .map((c) => {
        const own = kind === 'regroupement' ? null : view(grid, c.i, 250);
        const open = own ? visibleShare(own) : 0;
        // Une embuscade sans vue sur la voie ne sert à rien.
        const usable = kind !== 'embuscade' || waySeen(grid, c.i, own!) >= 6;
        return { ...c, own, usable, score: c.score + (kind === 'embuscade' ? 0 : 1.2 * open) };
      })
      .filter((c) => c.usable)
      .sort((a, b) => b.score - a.score);
    const best = checked[0];
    if (!best) continue;
    taken.push(best.i);
    out.push({ id: `${kind}:${spot(best.i)}:${s.target.ref}`, kind, at: grid.point(best.i), target: s.target.ref, facts: facts(best.i, kind, best.own) });
  }

  // L'itinéraire mène à la meilleure position trouvée plutôt que sur l'objectif lui-même.
  const goal = taken[0];
  const start = [...s.units].map((u) => ({ u, i: grid.index(u.at) })).filter((x) => x.i !== null).sort((a, b) => gap(a.i!, center) - gap(b.i!, center))[0];
  if (wanted.has('itinéraire couvert') && goal !== undefined && start && gap(start.i!, goal) > 150 && gap(start.i!, goal) < 2500) {
    const path = coveredPath(grid, start.i!, goal, s, [seen, ...threats]);
    path?.steps.forEach((i, n) =>
      out.push({
        id: `route:${spot(i)}:${s.target.ref}`, kind: 'itinéraire couvert', at: grid.point(i), target: s.target.ref, facts: [settingAt(grid, i)],
        route: { from: start.u.ref, step: n + 1, steps: path.steps.length, lengthM: path.lengthM, coveredShare: path.coveredShare },
      }),
    );
  }
  return out;
}

/** Itinéraire le moins visible de ceux d'en face, à tracer tel quel : départ, étapes, arrivée. */
export function routeBetween(grid: Grid, from: LonLat, to: LonLat, mask: Uint8Array, maxSlope: number, foes: readonly LonLat[]): { points: LonLat[]; lengthM: number; coveredShare: number } | null {
  const [a, b] = [grid.index(from), grid.index(to)];
  if (a === null || b === null || a === b) return null;
  const eyes = foes.flatMap((p) => grid.index(p) ?? []).slice(0, 3).map((i) => view(grid, i, REACH_M));
  const path = coveredPath(grid, a, b, { mask, maxSlope }, eyes, true);
  return path && { points: [from, ...path.steps.map((i) => grid.point(i)), to], lengthM: path.lengthM, coveredShare: path.coveredShare };
}

/** Cases de voie vues à moins de 60 m. */
function waySeen(grid: Grid, i: number, own: Uint8Array): number {
  const r = Math.round(60 / grid.cell);
  const [x, y] = [i % grid.width, Math.floor(i / grid.width)];
  let n = 0;
  for (let cy = Math.max(0, y - r); cy <= Math.min(grid.height - 1, y + r); cy++) {
    for (let cx = Math.max(0, x - r); cx <= Math.min(grid.width - 1, x + r); cx++) {
      const j = cy * grid.width + cx;
      if (own[j] === VISIBLE && (grid.cover[j] === ROAD || grid.cover[j] === PATH)) n++;
    }
  }
  return n;
}

const MAX_STEPS = 4;

/** Chemin le moins visible, puis ses étapes. Un pas d'environ 13 m. */
function coveredPath(grid: Grid, from: number, to: number, s: Pick<Situation, 'mask' | 'maxSlope'>, eyes: readonly Uint8Array[], straight = false): { steps: number[]; lengthM: number; coveredShare: number } | null {
  const K = 4;
  const { width, height, cell } = grid;
  const node = (i: number) => [Math.floor((i % width) / K), Math.floor(Math.floor(i / width) / K)] as const;
  const [ax, ay] = node(from);
  const [bx, by] = node(to);
  const pad = Math.ceil(300 / cell / K);
  const x0 = Math.max(0, Math.min(ax, bx) - pad);
  const y0 = Math.max(0, Math.min(ay, by) - pad);
  const w = Math.min(Math.floor((width - 1) / K), Math.max(ax, bx) + pad) - x0 + 1;
  const h = Math.min(Math.floor((height - 1) / K), Math.max(ay, by) + pad) - y0 + 1;
  const cellOf = (n: number) => ((Math.floor(n / w) + y0) * K) * width + ((n % w) + x0) * K;
  const start = (ay - y0) * w + ax - x0;
  const end = (by - y0) * w + bx - x0;
  const passable = (i: number) => s.mask[i] !== 0 && grid.cover[i] !== WATER && grid.cover[i] !== BUILDING;
  const weight = (n: number) => {
    const i = cellOf(n);
    if (!passable(i)) return Infinity;
    const c = grid.cover[i]!;
    return 1 + (c === FOREST || c === HEDGE ? 0 : grid.toCover[i]! <= 12 ? 0.5 : 1.5) + (eyes.some((e) => e[i] === VISIBLE) ? 3 : 0) + (grid.slope(i).deg > s.maxSlope ? 8 : 0);
  };
  const cost = new Float32Array(w * h).fill(Infinity);
  const came = new Int32Array(w * h).fill(-1);
  const done = new Uint8Array(w * h);
  // Tas binaire : [coût, nœud].
  const heap: Array<[number, number]> = [[0, start]];
  const push = (e: [number, number]) => {
    let i = heap.push(e) - 1;
    while (i && heap[(i - 1) >> 1]![0] > e[0]) {
      heap[i] = heap[(i - 1) >> 1]!;
      i = (i - 1) >> 1;
    }
    heap[i] = e;
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++;
        if (heap[c]![0] >= last[0]) break;
        heap[i] = heap[c]!;
        i = c;
      }
      heap[i] = last;
    }
    return top;
  };
  cost[start] = 0;
  while (heap.length) {
    const [, n] = pop();
    if (done[n]) continue;
    if (n === end) break;
    done[n] = 1;
    const [x, y] = [n % w, Math.floor(n / w)];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue;
        const m = n + dy * w + dx;
        const next = cost[n]! + (m === end ? 1 : weight(m)) * (dx && dy ? Math.SQRT2 : 1);
        if (next < cost[m]!) {
          cost[m] = next;
          came[m] = n;
          push([next, m]);
        }
      }
    }
  }
  if (cost[end] === Infinity) return null;
  const path: number[] = [];
  for (let n = end; n !== -1; n = came[n]!) path.unshift(cellOf(n));
  path[0] = from;
  path[path.length - 1] = to;
  const pos = (i: number) => [i % width, Math.floor(i / width)] as const;
  let lengthM = 0;
  let covered = 0;
  for (let k = 1; k < path.length; k++) {
    const [[xa, ya], [xb, yb]] = [pos(path[k - 1]!), pos(path[k]!)];
    const d = Math.hypot(xb - xa, yb - ya) * cell;
    lengthM += d;
    if (grid.cover[path[k]!] === FOREST || grid.cover[path[k]!] === HEDGE || grid.toCover[path[k]!]! <= 12) covered += d;
  }
  /** Le trait droit entre deux étapes doit rester permis : c'est lui qu'on dessinera. */
  const clear = (a: number, b: number) => {
    const [[xa, ya], [xb, yb]] = [pos(a), pos(b)];
    const n = Math.ceil(Math.hypot(xb - xa, yb - ya));
    for (let k = 1; k < n; k++) if (!passable(Math.round(ya + ((yb - ya) * k) / n) * width + Math.round(xa + ((xb - xa) * k) / n))) return false;
    return true;
  };
  const deviation = (k: number, a: number, b: number) => {
    const [[x, y], [xa, ya], [xb, yb]] = [pos(path[k]!), pos(path[a]!), pos(path[b]!)];
    return Math.abs((xb - xa) * (ya - y) - (xa - x) * (yb - ya)) / (Math.hypot(xb - xa, yb - ya) || 1) * cell;
  };
  const cuts = [0, path.length - 1];
  for (;;) {
    let worst: { at: number; gain: number } | null = null;
    for (let c = 1; c < cuts.length; c++) {
      const [a, b] = [cuts[c - 1]!, cuts[c]!];
      const blocked = !clear(path[a]!, path[b]!);
      for (let k = a + 1; k < b; k++) {
        if (s.mask[path[k]!] !== 1 || !grid.standable(path[k]!, s.maxSlope) || grid.toBuilding[path[k]!]! < WALL_M) continue;
        const gain = deviation(k, a, b) + (blocked ? 1000 : 0);
        if (gain > (worst?.gain ?? 25)) worst = { at: k, gain };
      }
    }
    if (!worst || cuts.length - 2 >= MAX_STEPS) break;
    cuts.push(worst.at);
    cuts.sort((a, b) => a - b);
  }
  if ((cuts.length === 2 && !straight) || cuts.some((c, k) => k > 0 && !clear(path[cuts[k - 1]!]!, path[c]!))) return null;
  return { steps: cuts.slice(1, -1).map((k) => path[k]!), lengthM: Math.round(lengthM / 10) * 10, coveredShare: covered / lengthM };
}
