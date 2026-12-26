import { describe, expect, it } from 'vitest';
import { rangeOf } from './reliefLayer';

describe('relief en couleur (D167)', () => {
  it('bornes de la zone affichée, sans les extrêmes isolés', () => {
    const slope = Array.from({ length: 1000 }, (_, i) => 200 + i / 10); // 200 à 300 m
    expect(rangeOf([...slope, 9000, -400])).toEqual([200, 300]);
  });
  it('terrain plat : au moins 20 m d\'écart, centré', () => {
    expect(rangeOf(Array(50).fill(100))).toEqual([90, 110]);
    expect(rangeOf([])).toBeNull();
  });
});
