import { describe, expect, it } from 'vitest';
import { HIDDEN, lonLatToWorld, metersPerPixel, terrariumHeight, VISIBLE, viewshed, visibleShare, worldToLonLat } from '../viewshed.js';

const flat = (w: number, h: number, z = 100) => ({ width: w, height: h, heights: new Float32Array(w * h).fill(z), cell: 5 });

describe('ligne de vue (D86)', () => {
  it('décode le terrarium et la projection', () => {
    expect(terrariumHeight(128, 0, 0)).toBe(0);
    expect(terrariumHeight(128, 100, 128)).toBe(100.5);
    const [x, y] = lonLatToWorld(2.35, 48.85, 15);
    const [lon, lat] = worldToLonLat(x, y, 15);
    expect(lon).toBeCloseTo(2.35, 9);
    expect(lat).toBeCloseTo(48.85, 9);
    expect(metersPerPixel(0, 15)).toBeCloseTo(4.777, 2);
  });

  it('terrain plat : tout le disque est visible, rien hors du rayon', () => {
    const g = flat(41, 41);
    const v = viewshed(g, 20, 20, 15, 1.7, 1.7);
    expect(visibleShare(v)).toBe(1);
    expect(v[0]).toBe(0);
    expect(v[20 * 41 + 35]).toBe(VISIBLE);
  });

  it('un mur cache ce qui est derrière, pas ce qui est devant', () => {
    const g = flat(41, 41);
    // Mur de 20 m sur la colonne x = 25.
    for (let y = 0; y < 41; y++) g.heights[y * 41 + 25] = 120;
    const v = viewshed(g, 20, 20, 18, 1.7, 1.7);
    expect(v[20 * 41 + 23]).toBe(VISIBLE);
    expect(v[20 * 41 + 25]).toBe(VISIBLE); // le haut du mur se voit
    expect(v[20 * 41 + 30]).toBe(HIDDEN);
    expect(v[20 * 41 + 10]).toBe(VISIBLE); // de l'autre côté, rien ne gêne
    // Perché à 60 m, on voit par-dessus.
    const high = viewshed(g, 20, 20, 18, 60, 1.7);
    expect(high[20 * 41 + 30]).toBe(VISIBLE);
  });
});

describe('ligne de vue avec obstacles', () => {
  it('un bois cache ce qui est derrière lui ; l\'observateur et la cible restent au sol', () => {
    const g = { ...flat(41, 41), obstacles: new Float32Array(41 * 41) };
    for (let y = 0; y < 41; y++) g.obstacles[y * 41 + 25] = 12;
    const v = viewshed(g, 20, 20, 18, 1.7, 1.7);
    expect(v[20 * 41 + 25]).toBe(VISIBLE); // la lisière se voit
    expect(v[20 * 41 + 30]).toBe(HIDDEN);
    // Depuis la lisière elle-même, on voit dehors : ses propres arbres ne le hissent pas ni ne l'aveuglent.
    const edge = viewshed(g, 25, 20, 15, 1.7, 1.7);
    expect(edge[20 * 41 + 30]).toBe(VISIBLE);
  });
});
