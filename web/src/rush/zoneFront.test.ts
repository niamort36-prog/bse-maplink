import { describe, expect, it } from 'vitest';
import { zoneFront } from './zoneFront';

type P = [number, number];
const K = 111_320 * Math.cos((48.85 * Math.PI) / 180);
/** Point à x, y mètres de l'origine. */
const at = (x: number, y: number): P => [2.35 + x / K, 48.85 + y / 110_540];
const poly = (pts: P[]) => ({ geometry: { type: 'Polygon' as const, coordinates: [[...pts, pts[0]!]] }, style: { radius: null } }) as never;
const square = poly([at(0, 0), at(600, 0), at(600, 400), at(0, 400)]);
const seed = (x: number, y: number) => [{ p: at(x, y), w: 1 }];

const ringArea = (r: P[]) => Math.abs(r.slice(0, -1).reduce((s, p, i) => s + (p[0] * r[i + 1]![1] - r[i + 1]![0] * p[1]) * K * 110_540, 0)) / 2;
const surface = (multi: P[][][]) => multi.reduce((s, poly) => s + poly.reduce((a, r, i) => a + (i === 0 ? 1 : -1) * ringArea(r), 0), 0);

describe('front rattaché à une zone (D143)', () => {
  it('chaque camp remplit sa part : à deux, ils couvrent toute la zone, coins compris', () => {
    const f = zoneFront(square, [seed(100, 200), seed(500, 200)])!;
    const [a, b] = f.areas.map((x) => surface(x as P[][][])) as [number, number];
    expect(a / 240_000).toBeGreaterThan(0.4);
    expect(b / 240_000).toBeGreaterThan(0.4);
    expect((a + b) / 240_000).toBeCloseTo(1, 2);
    expect(f.areas.flat(3).some((p) => Math.abs(p[0] - at(0, 0)[0]) < 1e-9 && Math.abs(p[1] - at(0, 0)[1]) < 1e-9)).toBe(true);
  });

  it('la ligne va d\'un bord à l\'autre de la zone sans en sortir', () => {
    const [line] = zoneFront(square, [seed(100, 200), seed(500, 200)])!.lines[0]!;
    const ys = line!.map((p) => (p[1] - 48.85) * 110_540);
    expect(Math.min(...ys)).toBeCloseTo(0, 0);
    expect(Math.max(...ys)).toBeCloseTo(400, 0);
    expect(Math.min(...ys)).toBeGreaterThan(-0.1);
    expect(Math.max(...ys)).toBeLessThan(400.1);
  });

  it('un seul camp tient quelque chose : toute la zone est à lui, sans ligne', () => {
    const f = zoneFront(square, [seed(100, 200), []])!;
    expect(surface(f.areas[0] as P[][][]) / 240_000).toBeCloseTo(1, 3);
    expect(f.areas[1]).toEqual([]);
    expect(f.lines.flat()).toEqual([]);
  });

  it('trois équipes, zone en L et point encerclé (trou) : tout est couvert une seule fois', () => {
    const ell = poly([at(0, 0), at(600, 0), at(600, 200), at(200, 200), at(200, 600), at(0, 600)]);
    const f = zoneFront(ell, [seed(80, 500), seed(500, 100), seed(100, 100)])!;
    expect(f.areas.reduce((s, x) => s + surface(x as P[][][]), 0) / 200_000).toBeCloseTo(1, 2);
    const around = [at(300, 50), at(300, 350), at(150, 200), at(450, 200), at(200, 100), at(400, 100), at(200, 300), at(400, 300)].map((p) => ({ p, w: 1 }));
    const g = zoneFront(square, [around, seed(300, 200)])!;
    expect(g.areas[0]!.some((p) => p.length === 2)).toBe(true);
    expect(g.areas.reduce((s, x) => s + surface(x as P[][][]), 0) / 240_000).toBeCloseTo(1, 2);
  });

  it('cercle accepté, simple ligne refusée ; assez rapide pour glisser à l\'écran', () => {
    const circle = { geometry: { type: 'Point', coordinates: at(0, 0) }, style: { radius: 300 } } as never;
    const camps = [seed(-100, 0), seed(100, 0)];
    expect(surface(zoneFront(circle, camps)!.areas[0] as P[][][])).toBeGreaterThan(100_000);
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) zoneFront(circle, camps);
    console.info(`front par image : ${((performance.now() - t0) / 10).toFixed(1)} ms`);
    expect(zoneFront({ geometry: { type: 'LineString', coordinates: [at(0, 0), at(1, 1)] }, style: {} } as never, camps)).toBeNull();
  });
});
