import { describe, expect, it } from 'vitest';
import { raisedHeight } from './raisedIcons';

describe('icônes surélevées en 3D (D78)', () => {
  it('à plat ou sans relief : rien ne monte ; inclinée : le mât grandit avec l\'inclinaison', () => {
    expect(raisedHeight(false, 60)).toBe(0);
    expect(raisedHeight(true, 0)).toBe(0);
    expect(raisedHeight(true, 5)).toBe(0);
    const mid = raisedHeight(true, 30);
    const high = raisedHeight(true, 70);
    expect(mid).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(mid);
    expect(high % 8).toBe(0);
  });
});
