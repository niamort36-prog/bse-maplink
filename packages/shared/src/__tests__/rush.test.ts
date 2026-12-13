import { describe, expect, it } from 'vitest';
import { advanceRush, currentSector, rushRulesOf } from '../rush.js';

const base = { dtMs: 1000, captureSec: 10, maxMultiplier: 3, defendersDrain: true, canProgress: true };

describe('mode Ruée (D87)', () => {
  it('règles par défaut, et règles abîmées remplacées', () => {
    expect(rushRulesOf({})).toMatchObject({ captureSec: 60, maxMultiplier: 3, defendersDrain: true, sectors: [] });
    expect(rushRulesOf({ captureSec: 'x' }).captureSec).toBe(60);
  });

  it('secteur actif : le premier pas encore pris, dans l\'ordre', () => {
    const s = [{ zoneId: 'a' }, { zoneId: 'b' }, { zoneId: 'c' }];
    expect(currentSector(s, new Set())).toBe('a');
    expect(currentSector(s, new Set(['a']))).toBe('b');
    expect(currentSector(s, new Set(['a', 'b', 'c']))).toBeNull();
  });

  it('la barre avance selon l\'écart, plafonné', () => {
    expect(advanceRush(0, { ...base, attackers: 1, defenders: 0 }).progress).toBeCloseTo(0.1);
    expect(advanceRush(0, { ...base, attackers: 3, defenders: 1 }).progress).toBeCloseTo(0.2);
    expect(advanceRush(0, { ...base, attackers: 9, defenders: 0 }).progress).toBeCloseTo(0.3);
    const done = advanceRush(0.95, { ...base, attackers: 2, defenders: 0 });
    expect(done).toMatchObject({ progress: 1, captured: true });
  });

  it('égalité : contesté, rien ne bouge ; défenseurs plus nombreux : la barre recule (ou s\'arrête)', () => {
    expect(advanceRush(0.5, { ...base, attackers: 2, defenders: 2 })).toEqual({ progress: 0.5, captured: false, contested: true });
    expect(advanceRush(0.5, { ...base, attackers: 1, defenders: 3 }).progress).toBeCloseTo(0.3);
    expect(advanceRush(0.05, { ...base, attackers: 0, defenders: 4 }).progress).toBe(0);
    expect(advanceRush(0.5, { ...base, attackers: 0, defenders: 4, defendersDrain: false }).progress).toBe(0.5);
    expect(advanceRush(0.5, { ...base, attackers: 0, defenders: 0 })).toEqual({ progress: 0.5, captured: false, contested: false });
  });

  it('partie en pause : rien ne bouge', () => {
    expect(advanceRush(0.5, { ...base, attackers: 5, defenders: 0, canProgress: false }).progress).toBe(0.5);
  });
});
