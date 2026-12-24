import { describe, expect, it } from 'vitest';
import { wheelLayout } from './wheel';

describe('Roue (D117)', () => {
  const screens = [[320, 568], [360, 740], [412, 892], [844, 390], [1280, 800]] as const;
  it('roue et sous-choix restent dans l\'écran, sans se chevaucher, où qu\'on appuie', () => {
    for (const [width, height] of screens)
      for (const [x, y] of [[0, 0], [width, 0], [width / 2, height / 2], [width, height]] as const)
        for (const count of [2, 7, 9, 10])
          for (let open = -1; open < count; open++)
            for (const children of [2, 3, 4, 6]) { // 4 : les perks de la roue, sans ceux des drapeaux ; 6 : les catégories de marqueurs
              const l = wheelLayout({ x, y, width, height, count, pin: count > 7 ? count - 1 : -1, open, children });
              const all = [...l.items, ...l.children];
              for (const p of all) {
                expect(l.cx + (p.x - 33) * l.scale).toBeGreaterThanOrEqual(0);
                expect(l.cx + (p.x + 33) * l.scale).toBeLessThanOrEqual(width);
                expect(l.cy + (p.y - 38) * l.scale).toBeGreaterThanOrEqual(0);
                expect(l.cy + (p.y + 38) * l.scale).toBeLessThanOrEqual(height);
              }
              all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(75.9)));
              expect(l.scale).toBeGreaterThan(0.7); // le pire : 320 px de large, six catégories
            }
  });
  it('l\'élément épinglé est à gauche, le premier en haut sinon', () => {
    const base = { x: 200, y: 400, width: 412, height: 892, count: 9, open: -1, children: 0 };
    expect(wheelLayout({ ...base, pin: 8 }).items[8]!.y).toBeCloseTo(0);
    expect(wheelLayout({ ...base, pin: 8 }).items[8]!.x).toBeLessThan(0);
    expect(wheelLayout({ ...base, pin: -1 }).items[0]!.x).toBeCloseTo(0);
  });
});
