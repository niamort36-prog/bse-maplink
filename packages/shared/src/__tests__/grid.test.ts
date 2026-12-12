import { describe, expect, it } from 'vitest';
import { gridCellAt, gridGeometry, gridLayout, gridLetters, gridProblem, GRID_MAX_CELLS } from '../grid.js';
import { zoneInputSchema } from '../zones.js';

// Rectangle d'environ 300 m (est-ouest) sur 200 m (nord-sud) vers Bourges.
const lat0 = 47.08;
const dLon100 = 100 / (111_320 * Math.cos((lat0 + 0.0009) * (Math.PI / 180)));
const dLat100 = 100 / 110_574;
const ring: [number, number][] = [
  [2.4, lat0],
  [2.4 + 3 * dLon100, lat0],
  [2.4 + 3 * dLon100, lat0 + 2 * dLat100],
  [2.4, lat0 + 2 * dLat100],
  [2.4, lat0],
];

describe('quadrillage', () => {
  it('nomme les colonnes A…Z puis AA, AB', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(gridLetters)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA']);
  });

  it('découpe le rectangle en carrés de la taille choisie', () => {
    const g = gridLayout(ring, 100);
    expect(g.cols).toBe(3);
    expect(g.rows).toBe(2);
    // Carrés de 50 m : deux fois plus dans chaque sens.
    const h = gridLayout(ring, 50);
    expect([h.cols, h.rows]).toEqual([6, 4]);
    // Un reste donne une colonne de plus (carrés entiers).
    expect(gridLayout(ring, 120).cols).toBe(3);
  });

  it('lettres de gauche à droite, chiffres de haut en bas', () => {
    const g = gridLayout(ring, 100);
    const north = lat0 + 2 * dLat100;
    expect(gridCellAt(g, 2.4 + 0.5 * dLon100, north - 0.5 * dLat100)).toBe('A1');
    expect(gridCellAt(g, 2.4 + 2.5 * dLon100, north - 0.5 * dLat100)).toBe('C1');
    expect(gridCellAt(g, 2.4 + 0.5 * dLon100, north - 1.5 * dLat100)).toBe('A2');
    expect(gridCellAt(g, 2.4 - dLon100, north - 0.5 * dLat100)).toBeNull();
  });

  it('trace les lignes et place lettres en haut/bas, chiffres à gauche/droite', () => {
    const { lines, labels } = gridGeometry(gridLayout(ring, 100));
    expect(lines).toHaveLength(4 + 3);
    expect(labels.filter((l) => l.side === 'top').map((l) => l.text)).toEqual(['A', 'B', 'C']);
    expect(labels.filter((l) => l.side === 'left').map((l) => l.text)).toEqual(['1', '2']);
  });

  it('refuse les carrés trop petits ou trop nombreux', () => {
    expect(gridProblem(ring, 100)).toBeNull();
    expect(gridProblem(ring, 5)).toMatch(/entre/);
    expect(gridProblem(ring, 10)).toBeNull();
    const big: [number, number][] = [[2, 47], [2.5, 47], [2.5, 47.3], [2, 47.3], [2, 47]];
    expect(gridProblem(big, 100)).toMatch(new RegExp(`${GRID_MAX_CELLS}`));
    expect(gridProblem(null, 100)).toMatch(/rectangle/);
  });

  it('une zone quadrillage exige un rectangle, une taille et aucun déclencheur', () => {
    const base = { name: 'Q', type: 'grid' as const, shape: 'rectangle' as const, geometry: { type: 'Polygon' as const, coordinates: [ring] } };
    expect(zoneInputSchema.safeParse({ ...base, style: { gridSize: 100 } }).success).toBe(true);
    expect(zoneInputSchema.safeParse({ ...base, style: {} }).success).toBe(false);
    expect(zoneInputSchema.safeParse({ ...base, shape: 'polygon', style: { gridSize: 100 } }).success).toBe(false);
    expect(zoneInputSchema.safeParse({ ...base, style: { gridSize: 100 }, triggers: [{ id: crypto.randomUUID(), on: 'enter' }] }).success).toBe(false);
  });
});
