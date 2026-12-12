import { describe, expect, it } from 'vitest';
import { enqueue, shouldSendPosition } from './model';

describe('émission radio (D73)', () => {
  it("à l'intervalle choisi, ou plus tôt après un grand déplacement (30 s au moins)", () => {
    const at_pos: [number, number] = [2.35, 48.85];
    expect(shouldSendPosition(null, 0, at_pos, 120_000)).toBe(true);
    expect(shouldSendPosition({ at: 0, at_pos }, 60_000, at_pos, 120_000)).toBe(false);
    expect(shouldSendPosition({ at: 0, at_pos }, 120_000, at_pos, 120_000)).toBe(true);
    expect(shouldSendPosition({ at: 0, at_pos }, 40_000, [2.3510, 48.85], 120_000)).toBe(true);
    expect(shouldSendPosition({ at: 0, at_pos }, 20_000, [2.3510, 48.85], 120_000)).toBe(false);
  });

  it('file de relais sans doublon, bornée', () => {
    let q = enqueue([], { key: 'a', v: 1 }, 2);
    q = enqueue(q, { key: 'a', v: 2 }, 2);
    q = enqueue(q, { key: 'b', v: 3 }, 2);
    q = enqueue(q, { key: 'c', v: 4 }, 2);
    expect(q.map((x) => x.key)).toEqual(['b', 'c']);
  });
});
