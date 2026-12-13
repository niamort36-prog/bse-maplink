import { describe, expect, it } from 'vitest';
import { chaikin, frontLines, zoneCenter } from './front';

/** Carré de ~70 m centré sur (lon, 48.85). */
const sq = (id: string, lon: number) => ({
  id,
  geometry: { type: 'Polygon' as const, coordinates: [[[lon - 0.0005, 48.8497], [lon + 0.0005, 48.8497], [lon + 0.0005, 48.8503], [lon - 0.0005, 48.8503], [lon - 0.0005, 48.8497]]] },
});
const zones = [sq('base', 2.34), sq('a', 2.35), sq('b', 2.36)];
const st = (captured: string[], current: string | null, progress = 0) => ({
  baseZoneId: 'base',
  sectors: ['a', 'b'].map((zoneId) => ({ zoneId, capturedAt: captured.includes(zoneId) ? '2026-01-01T00:00:00Z' : null })),
  current,
  progress,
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
    const start = frontLines(st([], 'a'), zones as never);
    expect(start.length).toBeGreaterThan(0);
    const l0 = meanLon(start[0]!);
    expect(l0).toBeGreaterThan(2.34);
    expect(l0).toBeLessThan(2.35);
    // Barre à 80 % : la ligne s'approche du secteur actif.
    const pushed = meanLon(frontLines(st([], 'a', 0.8), zones as never)[0]!);
    expect(pushed).toBeGreaterThan(l0);
    expect(pushed).toBeLessThan(2.35);
    // Alpha pris : la ligne passe entre Alpha et Bravo.
    const after = meanLon(frontLines(st(['a'], 'b'), zones as never)[0]!);
    expect(after).toBeGreaterThan(2.35);
    expect(after).toBeLessThan(2.36);
  });

  it('plus de ligne quand tout est pris, ni sans point attaquant', () => {
    expect(frontLines(st(['a', 'b'], null), zones as never)).toEqual([]);
    expect(frontLines({ ...st([], 'a'), baseZoneId: null }, zones as never)).toEqual([]);
  });

  it('lissage : les bouts restent, le nombre de points double', () => {
    const out = chaikin([[0, 0], [1, 0], [1, 1]]);
    expect(out[0]).toEqual([0, 0]);
    expect(out.at(-1)).toEqual([1, 1]);
    expect(out).toHaveLength(6);
  });
});
