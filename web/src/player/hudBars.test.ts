import { beforeAll, describe, expect, it, vi } from 'vitest';

let hud: typeof import('./HudBars');
beforeAll(async () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, removeEventListener() {} });
  hud = await import('./HudBars');
});

describe('bandeaux (D163)', () => {
  it('ruban : points cardinaux de part et d\'autre, rien sous l\'azimut, sans rupture au nord', () => {
    expect(hud.tapeMarks(273).filter((m) => m.label).map((m) => m.label)).toEqual(['SW', 'NW']);
    expect(hud.tapeMarks(350).filter((m) => m.label).map((m) => m.label)).toEqual(['NW', 'NE']);
  });
  it('échelle : la distance double quand on recule d\'un niveau', () => {
    expect(hud.metersAcross(150, 0, 16)).toBeCloseTo(179.1, 0);
    expect(hud.metersAcross(150, 45, 15) / hud.metersAcross(150, 45, 16)).toBeCloseTo(2);
  });
});
