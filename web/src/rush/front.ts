import type { Zone } from '@bse/shared';

/*
 * Ligne de front de la Ruée (D87), calculée sur l'appareil à partir de l'état
 * public (secteurs pris, secteur actif, barre). Chaque point du terrain revient
 * au camp dont le secteur le plus proche est le plus près : les secteurs pris
 * (et la zone de départ) aux attaquants, les autres aux défenseurs. La frontière
 * entre les deux est la ligne de front ; une légère ondulation déterministe la
 * rend organique, et le secteur actif l'attire à mesure que sa barre monte. Pur.
 */

type LonLat = [number, number];

export interface FrontInput {
  baseZoneId: string | null;
  sectors: ReadonlyArray<{ zoneId: string; capturedAt: string | null }>;
  current: string | null;
  progress: number;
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

/** Lignes de front (une ou plusieurs polylignes), vides tant qu'un camp n'a aucun point. */
export function frontLines(state: FrontInput, zones: readonly Pick<Zone, 'id' | 'geometry'>[]): LonLat[][] {
  const center = (id: string) => {
    const z = zones.find((x) => x.id === id);
    return z ? zoneCenter(z) : null;
  };
  const att: LonLat[] = [];
  const def: Array<{ p: LonLat; active: boolean }> = [];
  if (state.baseZoneId) {
    const c = center(state.baseZoneId);
    if (c) att.push(c);
  }
  for (const s of state.sectors) {
    const c = center(s.zoneId);
    if (!c) continue;
    if (s.capturedAt) att.push(c);
    else def.push({ p: c, active: s.zoneId === state.current });
  }
  if (!att.length || !def.length) return [];

  // Repère local en mètres (assez juste à l'échelle d'un terrain).
  const all = [...att, ...def.map((d) => d.p)];
  const lat0 = all.reduce((s, p) => s + p[1], 0) / all.length;
  const lon0 = all.reduce((s, p) => s + p[0], 0) / all.length;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_540;
  const toXY = (p: LonLat) => ({ x: (p[0] - lon0) * kx, y: (p[1] - lat0) * ky });
  const toLonLat = (x: number, y: number): LonLat => [lon0 + x / kx, lat0 + y / ky];

  const A: Seed[] = att.map((p) => ({ ...toXY(p), w: 1 }));
  // Le secteur actif cède du terrain à mesure que la barre monte : jusqu'à mi-chemin à 100 %.
  const D: Seed[] = def.map((d) => ({ ...toXY(d.p), w: d.active ? 1 + Math.min(1, Math.max(0, state.progress)) : 1 }));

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

  // Marching squares : segments de la courbe f = 0, puis raccordés en polylignes.
  const key = (p: [number, number]) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
  const segs: Array<[[number, number], [number, number]]> = [];
  const lerp = (a: number, b: number) => a / (a - b);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const v = [f[j]![i]!, f[j]![i + 1]!, f[j + 1]![i + 1]!, f[j + 1]![i]!];
      const corners: [number, number][] = [
        [i, j],
        [i + 1, j],
        [i + 1, j + 1],
        [i, j + 1],
      ];
      const cross: [number, number][] = [];
      for (let e = 0; e < 4; e++) {
        const a = v[e]!;
        const b = v[(e + 1) % 4]!;
        if (a < 0 !== b < 0) {
          const t = lerp(a, b);
          const ca = corners[e]!;
          const cb = corners[(e + 1) % 4]!;
          cross.push([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t]);
        }
      }
      if (cross.length === 2) segs.push([cross[0]!, cross[1]!]);
      else if (cross.length === 4) {
        segs.push([cross[0]!, cross[1]!]);
        segs.push([cross[2]!, cross[3]!]);
      }
    }
  }
  const lines = joinSegments(segs, key);
  return lines
    .filter((l) => l.length >= 3)
    .map((l) => chaikin(chaikin(l)).map(([i, j]) => toLonLat(x0 + i * step, y0 + j * step)));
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
