import { describe, expect, it } from 'vitest';
import { chaikin, frontInput, frontLines, zoneCenter } from './front';

/** Carré de ~70 m centré sur (lon, 48.85). */
const sq = (id: string, lon: number) => ({
  id,
  geometry: { type: 'Polygon' as const, coordinates: [[[lon - 0.0005, 48.8497], [lon + 0.0005, 48.8497], [lon + 0.0005, 48.8503], [lon - 0.0005, 48.8503], [lon - 0.0005, 48.8497]]] },
});
const zones = [sq('base', 2.34), sq('a', 2.35), sq('b', 2.36)];
const st = (captured: string[], progress: Record<string, number> = {}, lines = [0, 1]) =>
  frontInput({
    baseZoneId: 'base',
    sectors: ['a', 'b'].map((zoneId, i) => ({ zoneId, line: lines[i]!, capturedAt: captured.includes(zoneId) ? '2026-01-01T00:00:00Z' : null, progress: progress[zoneId] ?? 0, contested: false, counts: null })),
  });
/** Longitude moyenne d'une ligne de front (elle court du nord au sud entre les camps). */
const meanLon = (l: [number, number][]) => l.reduce((s, p) => s + p[0], 0) / l.length;

describe('ligne de front de la Ruée (D87)', () => {
  it('centre d\'une zone : cercle ou polygone', () => {
    expect(zoneCenter({ geometry: { type: 'Point', coordinates: [2, 48] } } as never)).toEqual([2, 48]);
    const c = zoneCenter(sq('x', 2.35) as never)!;
    expect(c[0]).toBeCloseTo(2.35, 6);
    expect(c[1]).toBeCloseTo(48.85, 6);
  });

  it('entre la base et le premier secteur, puis avance avec les prises', () => {
    const start = frontLines(st([]), zones as never);
    expect(start.length).toBeGreaterThan(0);
    const l0 = meanLon(start[0]!);
    expect(l0).toBeGreaterThan(2.34);
    expect(l0).toBeLessThan(2.35);
    // Barre à 80 % : la ligne s'approche du secteur actif.
    const pushed = meanLon(frontLines(st([], { a: 0.8 }), zones as never)[0]!);
    expect(pushed).toBeGreaterThan(l0);
    expect(pushed).toBeLessThan(2.35);
    // Alpha pris : la ligne passe entre Alpha et Bravo.
    const after = meanLon(frontLines(st(['a']), zones as never)[0]!);
    expect(after).toBeGreaterThan(2.35);
    expect(after).toBeLessThan(2.36);
  });

  it('ligne de deux secteurs côte à côte : un seul pris ne fait pas passer le front', () => {
    // Alpha et Bravo à la même longitude, l'un au nord de l'autre : une ligne.
    const side = [sq('base', 2.34), sq('a', 2.35), { ...sq('b', 2.35), geometry: { ...sq('b', 2.35).geometry, coordinates: [sq('b', 2.35).geometry.coordinates[0]!.map(([x, y]) => [x!, y! + 0.004])] } }];
    const line = (captured: string[]) => frontLines(st(captured, {}, [0, 0]), side as never);
    const l0 = Math.max(...line([]).flat().map((p) => p[0]));
    expect(l0).toBeLessThan(2.35);
    // Alpha pris, Bravo debout : le front s'approche mais ne passe aucun des deux.
    const half = line(['a']).flat().map((p) => p[0]);
    expect(Math.max(...half)).toBeLessThan(2.35);
    expect(Math.max(...half)).toBeGreaterThan(l0 - 1e-9);
    // Toute la ligne prise : plus de défenseur, plus de front.
    expect(line(['a', 'b'])).toEqual([]);
  });

  it('glissement : le front passe d\'un côté à l\'autre du secteur quand il change de camp', () => {
    const at = (shift: number) => meanLon(frontLines({ baseZoneId: 'base', sectors: [{ zoneId: 'a', shift, pull: 0 }, { zoneId: 'b', shift: 0, pull: 0 }] }, zones as never)[0]!);
    const xs = [0, 0.25, 0.5, 0.75, 1].map(at);
    for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThanOrEqual(xs[i - 1]! - 1e-6);
    expect(xs[0]!).toBeLessThan(2.35);
    expect(xs[4]!).toBeGreaterThan(2.35);
  });

  it('plus de ligne quand tout est pris, ni sans point attaquant', () => {
    expect(frontLines(st(['a', 'b']), zones as never)).toEqual([]);
    expect(frontLines({ ...st([]), baseZoneId: null }, zones as never)).toEqual([]);
  });

  it('lissage : les bouts restent, le nombre de points double', () => {
    const out = chaikin([[0, 0], [1, 0], [1, 1]]);
    expect(out[0]).toEqual([0, 0]);
    expect(out.at(-1)).toEqual([1, 1]);
    expect(out).toHaveLength(6);
  });
});
