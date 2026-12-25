import type { RushState, Zone } from '@bse/shared';

/*
 * Ligne de front de la Ruée (D87), calculée sur l'appareil à partir de l'état
 * public. Chaque point du terrain revient au camp dont le secteur le plus proche
 * est le plus près : les secteurs des lignes prises en entier (et la zone de
 * départ) aux attaquants, les autres aux défenseurs — un secteur pris dans une
 * ligne pas encore finie reste derrière le front. La frontière entre les deux
 * est la ligne de front ; une légère ondulation déterministe la rend organique,
 * et la ligne active l'attire à mesure qu'elle tombe, sans jamais la faire
 * passer. Pur.
 */

type LonLat = [number, number];

export interface FrontSector {
  zoneId: string;
  /** Camp du secteur : 0 défense, 1 attaque ; entre les deux pendant que le front glisse. */
  shift: number;
  /** Attraction du front vers ce secteur de la défense (0 à PULL_MAX). */
  pull: number;
}

export interface FrontInput {
  baseZoneId: string | null;
  sectors: readonly FrontSector[];
}

/** Au plus, le front fait 60 % du chemin vers un secteur de la ligne active : il ne le passe jamais. */
export const PULL_MAX = 0.6;

/**
 * Entrée du front d'après l'état de la Ruée : un secteur passe à l'attaque
 * quand toute sa ligne est prise ; la ligne active attire le front selon sa
 * part tombée (secteurs pris et barres).
 */
export function frontInput(state: Pick<RushState, 'baseZoneId' | 'sectors'>): FrontInput {
  const byLine = new Map<number, Array<RushState['sectors'][number]>>();
  for (const s of state.sectors) byLine.set(s.line, [...(byLine.get(s.line) ?? []), s]);
  const done = (line: number) => byLine.get(line)!.every((s) => s.capturedAt);
  const firstOpen = [...byLine.keys()].sort((a, b) => a - b).find((l) => !done(l));
  const completion =
    firstOpen === undefined ? 0 : byLine.get(firstOpen)!.reduce((sum, s) => sum + (s.capturedAt ? 1 : Math.min(1, Math.max(0, s.progress))), 0) / byLine.get(firstOpen)!.length;
  return {
    baseZoneId: state.baseZoneId,
    sectors: state.sectors.map((s) => ({
      zoneId: s.zoneId,
      shift: done(s.line) ? 1 : 0,
      pull: s.line === firstOpen ? PULL_MAX * completion : 0,
    })),
  };
}

/** Poids d'un secteur qui change de camp : très faible au milieu du glissement, normal aux bouts. */
const MAX_W = 60;
function seedOf(s: FrontSector): { side: 'att' | 'def'; w: number } {
  const t = Math.min(1, Math.max(0, s.shift));
  if (t < 0.5) return { side: 'def', w: Math.min(MAX_W, (1 + s.pull) / Math.max(1e-3, 1 - 2 * t)) };
  return { side: 'att', w: Math.min(MAX_W, 1 / Math.max(1e-3, 2 * t - 1)) };
}

/** Centre d'une zone : centre du cercle, ou moyenne des sommets. */
export function zoneCenter(z: Pick<Zone, 'geometry'>): LonLat | null {
  const g = z.geometry;
  if (g.type === 'Point') return g.coordinates as LonLat;
  const ring = g.type === 'Polygon' ? g.coordinates[0]! : g.coordinates;
  const pts = ring.length > 1 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  if (!pts.length) return null;
  return [pts.reduce((s, p) => s + p[0]!, 0) / pts.length, pts.reduce((s, p) => s + p[1]!, 0) / pts.length];
}

interface Seed {
  x: number;
  y: number;
  /** Poids multiplicatif de la distance : > 1, le camp recule devant ce point. */
  w: number;
}

const GRID = 72;

/** Points tenus par l'attaque et par la défense, pour tracer le front. */
export function frontSeeds(state: FrontInput, zones: readonly Pick<Zone, 'id' | 'geometry'>[]): { att: Array<{ p: LonLat; w: number }>; def: Array<{ p: LonLat; w: number }> } {
  const center = (id: string) => {
    const z = zones.find((x) => x.id === id);
    return z ? zoneCenter(z) : null;
  };
  const att: Array<{ p: LonLat; w: number }> = [];
  const def: Array<{ p: LonLat; w: number }> = [];
  if (state.baseZoneId) {
    const c = center(state.baseZoneId);
    if (c) att.push({ p: c, w: 1 });
  }
  for (const s of state.sectors) {
    const c = center(s.zoneId);
    if (!c) continue;
    const seed = seedOf(s);
    (seed.side === 'att' ? att : def).push({ p: c, w: seed.w });
  }
  return { att, def };
}

/** Lignes de front (une ou plusieurs polylignes), vides tant qu'un camp n'a aucun point. */
export function frontLines(state: FrontInput, zones: readonly Pick<Zone, 'id' | 'geometry'>[]): LonLat[][] {
  const { att, def } = frontSeeds(state, zones);
  return frontBetween(att, def);
}

/**
 * Frontière entre deux camps (points pondérés) : chaque point du terrain revient
 * au camp du point le plus proche (distance × poids), avec une légère ondulation.
 * Sert à la Ruée et à la ligne de front des drapeaux (D91). Vide si un camp n'a
 * aucun point. Pur.
 */
export function frontBetween(att: ReadonlyArray<{ p: LonLat; w: number }>, def: ReadonlyArray<{ p: LonLat; w: number }>): LonLat[][] {
  if (!att.length || !def.length) return [];

  // Repère local en mètres (assez juste à l'échelle d'un terrain).
  const all = [...att, ...def].map((d) => d.p);
  const lat0 = all.reduce((s, p) => s + p[1], 0) / all.length;
  const lon0 = all.reduce((s, p) => s + p[0], 0) / all.length;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_540;
  const toXY = (p: LonLat) => ({ x: (p[0] - lon0) * kx, y: (p[1] - lat0) * ky });
  const toLonLat = (x: number, y: number): LonLat => [lon0 + x / kx, lat0 + y / ky];

  const A: Seed[] = att.map((d) => ({ ...toXY(d.p), w: d.w }));
  const D: Seed[] = def.map((d) => ({ ...toXY(d.p), w: d.w }));

  const xs = [...A, ...D].map((s) => s.x);
  const ys = [...A, ...D].map((s) => s.y);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 200);
  const pad = span * 0.45;
  const x0 = Math.min(...xs) - pad;
  const y0 = Math.min(...ys) - pad;
  const size = span + 2 * pad;
  const step = size / GRID;
  // Ondulation : quelques pour cent de l'étendue, sur des longueurs d'onde de terrain.
  const amp = span * 0.025;
  const wave = (x: number, y: number) => amp * (Math.sin(x / (span * 0.11) + 1.3) + Math.sin(y / (span * 0.09) + 0.4) + 0.6 * Math.sin((x - y) / (span * 0.05)));
  const nearest = (seeds: Seed[], x: number, y: number) => Math.min(...seeds.map((s) => Math.hypot(x - s.x, y - s.y) * s.w));
  const field = (x: number, y: number) => nearest(A, x, y) - nearest(D, x, y) + wave(x, y);

  const f: number[][] = [];
  for (let j = 0; j <= GRID; j++) {
    const row: number[] = [];
    for (let i = 0; i <= GRID; i++) row.push(field(x0 + i * step, y0 + j * step));
    f.push(row);
  }

  return contour(GRID, (i, j) => f[j]![i]!)
    .filter((l) => l.length >= 3)
    .map((l) => chaikin(chaikin(l)).map(([i, j]) => toLonLat(x0 + i * step, y0 + j * step)));
}

/**
 * Marching squares sur une grille de `n` cases : bords (en cases) de la région où tous les champs sont négatifs,
 * raccordés en polylignes ; une ligne fermée répète son premier point.
 */
export function contour(n: number, ...fields: Array<(i: number, j: number) => number>): [number, number][][] {
  const inside = (p: [number, number]) => fields.every((f) => f(p[0], p[1]) < 0);
  /** Passage du bord entre un nœud dedans et un nœud dehors : le premier champ qui s'annule. */
  const crossing = (a: [number, number], b: [number, number]): [number, number] => {
    const t = Math.min(...fields.map((f) => [f(...a), f(...b)] as const).filter(([, vb]) => vb >= 0).map(([va, vb]) => va / (va - vb)));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const segs: Array<[[number, number], [number, number]]> = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const corners: [number, number][] = [
        [i, j],
        [i + 1, j],
        [i + 1, j + 1],
        [i, j + 1],
      ];
      const within = corners.map(inside);
      const cross: [number, number][] = [];
      for (let e = 0; e < 4; e++) {
        const o = (e + 1) % 4;
        // Toujours du nœud dedans vers celui dehors : deux cases voisines trouvent exactement le même point.
        if (within[e] !== within[o]) cross.push(within[e] ? crossing(corners[e]!, corners[o]!) : crossing(corners[o]!, corners[e]!));
      }
      if (cross.length === 2) segs.push([cross[0]!, cross[1]!]);
      else if (cross.length === 4) {
        segs.push([cross[0]!, cross[1]!]);
        segs.push([cross[2]!, cross[3]!]);
      }
    }
  }
  return joinSegments(segs, (p) => `${p[0]},${p[1]}`);
}

/** Raccorde des segments qui se touchent en polylignes. */
function joinSegments(segs: Array<[[number, number], [number, number]]>, key: (p: [number, number]) => string): [number, number][][] {
  const ends = new Map<string, number[]>();
  segs.forEach(([a, b], idx) => {
    for (const p of [a, b]) {
      const k = key(p);
      ends.set(k, [...(ends.get(k) ?? []), idx]);
    }
  });
  const used = new Set<number>();
  const out: [number, number][][] = [];
  for (let s = 0; s < segs.length; s++) {
    if (used.has(s)) continue;
    used.add(s);
    const line: [number, number][] = [segs[s]![0], segs[s]![1]];
    // Prolonge des deux côtés tant qu'un segment libre touche le bout.
    for (const atEnd of [true, false]) {
      for (;;) {
        const tip = atEnd ? line.at(-1)! : line[0]!;
        const next = (ends.get(key(tip)) ?? []).find((i) => !used.has(i));
        if (next === undefined) break;
        used.add(next);
        const [a, b] = segs[next]!;
        const other = key(a) === key(tip) ? b : a;
        if (atEnd) line.push(other);
        else line.unshift(other);
      }
    }
    out.push(line);
  }
  return out;
}

/** Lissage de Chaikin (les bouts restent en place). */
export function chaikin(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number][] = [pts[0]!];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[i + 1]!;
    out.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
  }
  out.push(pts.at(-1)!);
  return out;
}
