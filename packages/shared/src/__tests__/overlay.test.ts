import { describe, expect, it } from 'vitest';
import { FULL_CROP, initialPlacement, localOffset, overlayCorners, overlayHeightM, overlayVisibleTo, recrop, rotationFrom, rotationHandle, widthFrom, type LonLat } from '../overlay.js';

const C: LonLat = [1.233, 43.634];
const base = { ...initialPlacement(C, 200), imageWidth: 2000, imageHeight: 1000 };
const near = (a: number, b: number, eps = 0.05) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('images superposées (D100)', () => {
  it('coins dans l\'ordre de MapLibre, aux bonnes distances, proportions de l\'image', () => {
    expect(overlayHeightM(base)).toBe(100);
    const [tl, tr, br, bl] = overlayCorners(base).map((p) => localOffset(C, p));
    near(tl!.east, -100); near(tl!.north, 50);
    near(tr!.east, 100); near(tr!.north, 50);
    near(br!.east, 100); near(br!.north, -50);
    near(bl!.east, -100); near(bl!.north, -50);
  });

  it('rotation horaire : à 90°, le haut de l\'image regarde l\'est', () => {
    const o = { ...base, rotation: 90 };
    const [tl, tr] = overlayCorners(o).map((p) => localOffset(C, p));
    near(tl!.east, 50); near(tl!.north, 100);
    near(tr!.east, 50); near(tr!.north, -100);
    // La poignée de rotation est à l'est ; la reposer au sud donne 180°.
    near(localOffset(C, rotationHandle(o)).north, 0);
    near(rotationFrom(o, [C[0], C[1] - 0.001]), 180, 0.2);
  });

  it('redimensionner par un coin garde les proportions', () => {
    const [, tr] = overlayCorners({ ...base, widthM: 400 });
    near(widthFrom(base, tr!), 400, 0.2);
  });

  it('recadrer ne déplace pas l\'image sur le terrain', () => {
    const o = { ...base, rotation: 30 };
    const crop = { x: 0.5, y: 0, w: 0.5, h: 0.5 };
    const next = { ...o, ...recrop(o, crop) };
    // Le quart haut droit : même échelle (100 m de large), son coin haut droit inchangé.
    near(next.widthM, 100);
    near(overlayHeightM(next), 50);
    const before = localOffset(C, overlayCorners(o)[1]);
    const after = localOffset(C, overlayCorners(next)[1]);
    near(before.east, after.east); near(before.north, after.north);
    // Et revenir à l'image entière rend le placement de départ.
    const back = recrop(next, FULL_CROP);
    near(back.widthM, 200);
    near(localOffset(C, back.center).east, 0); near(localOffset(C, back.center).north, 0);
  });

  it('visibilité : tous, une équipe, orgas', () => {
    expect(overlayVisibleTo({ visibility: 'all', teamId: null }, { orga: false, teamId: 'a' })).toBe(true);
    expect(overlayVisibleTo({ visibility: 'team', teamId: 'a' }, { orga: false, teamId: 'a' })).toBe(true);
    expect(overlayVisibleTo({ visibility: 'team', teamId: 'a' }, { orga: false, teamId: 'b' })).toBe(false);
    expect(overlayVisibleTo({ visibility: 'orga', teamId: null }, { orga: false, teamId: 'a' })).toBe(false);
    expect(overlayVisibleTo({ visibility: 'orga', teamId: null }, { orga: true })).toBe(true);
  });
});
