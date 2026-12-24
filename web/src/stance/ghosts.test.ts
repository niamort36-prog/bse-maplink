import { describe, expect, it } from 'vitest';
import type { Stance } from '@bse/shared';
import { destination, type LonLat } from '../objects/geometry';
import { placeSlots } from './ghosts';

const spot: LonLat = [2.35, 48.85];
const stance: Stance = { leaderId: 'c', kind: 'sector', shape: null, spacing: 10, axis: 0, leader: null, slots: [{ membershipId: 'a', position: spot, facing: 90, arc: 90 }] };

describe('fantômes du dispositif (D121)', () => {
  it('s\'effacent à l\'arrivée, reviennent si l\'homme s\'écarte, et repartent de zéro pour un nouveau dispositif', () => {
    const memory = new Map<string, boolean>();
    const shown = (m: number | null, s = stance) => placeSlots(s, () => (m === null ? null : destination(spot, 0, m)), memory)[0]!.shown;
    expect([null, 30, 4, 7, 12, 7].map((m) => shown(m))).toEqual([true, true, false, false, true, true]);
    shown(2);
    expect(shown(7, { ...stance, kind: 'formation', shape: 'line' })).toBe(true);
  });
});
