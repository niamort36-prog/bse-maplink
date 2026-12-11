import { describe, expect, it } from 'vitest';
import { SLOT_MS, slotOf, slotRange, slotsToLoad } from './slots';

describe('tranches du replay', () => {
  const start = 1_000_000;
  it('créneau du curseur et ses bornes', () => {
    expect(slotOf(start, start)).toBe(0);
    expect(slotOf(start, start + SLOT_MS)).toBe(1);
    expect(slotOf(start, start - 5)).toBe(0);
    expect(slotRange(start, 2)).toEqual([start + 2 * SLOT_MS, start + 3 * SLOT_MS]);
  });
  it('charge le créneau courant et le suivant, sans dépasser la fin ni recharger', () => {
    const end = start + SLOT_MS * 1.5;
    expect(slotsToLoad(start, end, start + 10, new Set())).toEqual([0, 1]);
    expect(slotsToLoad(start, end, start + 10, new Set([0]))).toEqual([1]);
    expect(slotsToLoad(start, end, end, new Set([0]))).toEqual([1]);
    expect(slotsToLoad(start, start + 10, start, new Set())).toEqual([0]);
  });
});
