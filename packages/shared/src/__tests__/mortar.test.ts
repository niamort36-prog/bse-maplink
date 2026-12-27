import { describe, expect, it } from 'vitest';
import { bsmSessionSchema, impactAtMs, impactRadius, isStaleShot, mortarLinkOf, shotZone } from '../mortar.js';

describe('BravoSierraMortar (D79)', () => {
  it('rayon d\'effet : 20 m par unité de charge, comme BSM', () => {
    expect(impactRadius(undefined)).toBe(20);
    expect(impactRadius(2.5)).toBe(50);
  });

  it("heure d'impact : temps de vol restant depuis la réception, borné", () => {
    expect(impactAtMs({ time: 10, firedAt: 1000 }, 3000)).toBe(11_000);
    // Horloge du tireur en avance : pas plus que le temps de vol.
    expect(impactAtMs({ time: 10, firedAt: 9000 }, 3000)).toBe(13_000);
    // Déjà tombé : tout de suite.
    expect(impactAtMs({ time: 5, firedAt: 0 }, 60_000)).toBe(60_000);
    expect(isStaleShot({ time: 5, firedAt: 0 }, 60_000)).toBe(true);
    expect(isStaleShot({ time: 5, firedAt: 50_000 }, 60_000)).toBe(false);
  });

  it('code de session sans caractère de chemin ; liaison abîmée : valeurs par défaut', () => {
    expect(bsmSessionSchema.safeParse('op-frontline_1').success).toBe(true);
    expect(bsmSessionSchema.safeParse('a/b').success).toBe(false);
    expect(bsmSessionSchema.safeParse('a.b').success).toBe(false);
    expect(mortarLinkOf({ session: 42 })).toMatchObject({ enabled: false, session: '', teams: { blue: null, red: null } });
    // Liaison enregistrée avant les obus IEM (D171) : tout coupé, comme annoncé à l'orga.
    expect(mortarLinkOf({ enabled: true, session: 'x' }).emp).toEqual({ jamMap: true, disruptChat: true, jamPerks: true });
  });

  it('zone des obus spéciaux (D171) : valeurs par défaut, bornes, traînée du seul nuage', () => {
    const end = { lat: 48.86, lng: 2.36 };
    const tail = { lat: 48.861, lng: 2.36 };
    expect(shotZone({ end })).toBeNull();
    expect(shotZone({ end, fx: 'emp', tail })).toEqual({ kind: 'emp', radius: 100, durationSec: 300, delaySec: null, tail: null });
    expect(shotZone({ end, fx: 'gas', tail })).toEqual({ kind: 'gas', radius: 40, durationSec: 180, delaySec: 30, tail });
    expect(shotZone({ end, fx: 'gas', radius: 1e9, dur: 1e9, delay: 1e9, tail: { lat: 10, lng: 10 } })).toEqual({ kind: 'gas', radius: 2000, durationSec: 3600, delaySec: 3600, tail: null });
  });
});
