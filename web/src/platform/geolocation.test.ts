import { describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({}), Capacitor: { isNativePlatform: () => false } }));
const { isSignificantFix } = await import('./geolocation');

const base = { lon: 1.2337, lat: 43.6343, accuracy: 5, heading: null, timestamp: 0 };

describe('relevés GPS transmis à l\'écran', () => {
  it('le premier passe, un relevé identique une seconde après non', () => {
    expect(isSignificantFix(null, base)).toBe(true);
    expect(isSignificantFix(base, { ...base, timestamp: 1000 })).toBe(false);
  });
  it('passe dès un mètre de déplacement, une précision ou un cap qui change', () => {
    expect(isSignificantFix(base, { ...base, lat: base.lat + 0.00002, timestamp: 1000 })).toBe(true); // ~2 m
    expect(isSignificantFix(base, { ...base, lat: base.lat + 0.000005, timestamp: 1000 })).toBe(false); // ~0,5 m
    expect(isSignificantFix(base, { ...base, accuracy: 9, timestamp: 1000 })).toBe(true);
    expect(isSignificantFix({ ...base, heading: 358 }, { ...base, heading: 2, timestamp: 1000 })).toBe(false);
    expect(isSignificantFix({ ...base, heading: 10 }, { ...base, heading: 30, timestamp: 1000 })).toBe(true);
  });
  it('au moins un relevé toutes les 5 s, même immobile', () => {
    expect(isSignificantFix(base, { ...base, timestamp: 5000 })).toBe(true);
  });
});
