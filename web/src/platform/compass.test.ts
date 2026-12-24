import { describe, expect, it } from 'vitest';
import { headingFrom } from './compass';

const near = (got: number, want: number) => expect(Math.abs(((got - want + 540) % 360) - 180)).toBeLessThan(0.5);

describe('azimut du téléphone (D134)', () => {
  it('à plat, en portrait : nord, est, ouest', () => {
    near(headingFrom(0, 0, 0, 0), 0);
    near(headingFrom(270, 0, 0, 0), 90);
    near(headingFrom(90, 0, 0, 0), 270);
  });
  it('à plat, en paysage : le haut de l\'écran est le côté du téléphone', () => {
    near(headingFrom(0, 0, 0, 90), 90);
    near(headingFrom(0, 0, 0, 270), 270);
  });
  it('se redresse sans changer d\'azimut, en portrait comme en paysage', () => {
    for (const tilt of [0, 20, 45, 70, 89]) {
      near(headingFrom(300, tilt, 0, 0), 60);
      near(headingFrom(30, 0, -tilt, 90), 60);
      near(headingFrom(210, 0, tilt, 270), 60);
    }
  });
});
