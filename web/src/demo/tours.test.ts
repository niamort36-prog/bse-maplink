import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOURS } from './tours';
import shots from './shots.json';

describe('démos', () => {
  it('chaque étape a son écran, et le bouton cité y est repéré', () => {
    const all = shots as unknown as Record<string, Record<string, number[]>>;
    const broken = TOURS.flatMap((tour) =>
      tour.steps
        .filter((s) => !existsSync(new URL(`../../public/demo/${s.shot}.webp`, import.meta.url)) || !all[s.shot] || (s.target && !all[s.shot]![s.target]))
        .map((s) => `${tour.id} : ${s.shot}.${s.target}`),
    );
    expect(broken).toEqual([]);
  });

  it('les identifiants de visite sont uniques (adresse /demo/…)', () => {
    expect(new Set(TOURS.map((x) => x.id)).size).toBe(TOURS.length);
  });
});
