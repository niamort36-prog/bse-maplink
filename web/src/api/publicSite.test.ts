import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../platform/native', () => ({ isNative: true }));

describe('liens partagés depuis les apps', () => {
  afterEach(() => vi.unstubAllEnvs());
  it("prennent l'adresse du site publié, pas celle de l'app (capacitor://localhost)", async () => {
    vi.stubEnv('VITE_UPDATE_URL', 'https://exemple.github.io/bse-maplink/native/version.json');
    const { joinUrl, flagQrUrl, tokenFromText } = await import('./client');
    expect(joinUrl('abc.XyZ')).toBe('https://exemple.github.io/bse-maplink/join/abc.XyZ');
    expect(flagQrUrl('K7Q2')).toBe('https://exemple.github.io/bse-maplink/f/K7Q2');
    expect(tokenFromText(joinUrl('abc.XyZ'))).toBe('abc.XyZ');
  });
});
