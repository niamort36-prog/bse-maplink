import { describe, expect, it } from 'vitest';
import { activeLine, activeSectors, advanceRush, rushAt, rushRulesOf, sectorLines } from '../rush.js';

const base = { dtMs: 1000, captureSec: 10, maxMultiplier: 3, defendersDrain: true, canProgress: true };

describe('mode Ruée (D87)', () => {
  it('règles par défaut, et règles abîmées remplacées', () => {
    expect(rushRulesOf({})).toMatchObject({ captureSec: 60, maxMultiplier: 3, defendersDrain: true, sectors: [] });
    expect(rushRulesOf({ captureSec: 'x' }).captureSec).toBe(60);
  });

  it('secteurs actifs : la première ligne pas encore prise en entier', () => {
    const s = [{ zoneId: 'a' }, { zoneId: 'b' }, { zoneId: 'c', withPrevious: true }, { zoneId: 'd' }];
    expect(sectorLines(s)).toEqual([0, 1, 1, 2]);
    expect(activeSectors(s, new Set())).toEqual(['a']);
    expect(activeSectors(s, new Set(['a']))).toEqual(['b', 'c']);
    // b pris : c reste à prendre, la ligne 1 n'est pas finie.
    expect(activeSectors(s, new Set(['a', 'b']))).toEqual(['c']);
    expect(activeLine(s, new Set(['a', 'b']))).toBe(1);
    expect(activeSectors(s, new Set(['a', 'b', 'c']))).toEqual(['d']);
    expect(activeLine(s, new Set(['a', 'b', 'c', 'd']))).toBeNull();
    // Le premier secteur ouvre toujours une ligne, même marqué « avec le précédent ».
    expect(sectorLines([{ withPrevious: true }, { withPrevious: true }])).toEqual([0, 0]);
  });

  it('replay : secteurs pris d\'après le journal, remise à zéro comprise', () => {
    const rules = { attackerTeamId: '11111111-1111-4111-8111-111111111111', baseZoneId: null, sectors: [{ zoneId: 'a', withPrevious: false }, { zoneId: 'b', withPrevious: false }, { zoneId: 'c', withPrevious: true }] };
    const ev = (type: string, at: number, payload: Record<string, unknown> = {}) => ({ type, occurredAt: new Date(at).toISOString(), payload });
    const events = [ev('rush_captured', 10, { zoneId: 'a' }), ev('rush_reset', 20), ev('rush_captured', 30, { zoneId: 'a' }), ev('rush_captured', 40, { zoneId: 'b' })];
    expect(rushAt(rules, events, 15)!.active).toEqual(['b', 'c']);
    expect(rushAt(rules, events, 25)!.active).toEqual(['a']);
    const late = rushAt(rules, events, 50)!;
    expect(late.active).toEqual(['c']);
    expect(late.line).toBe(1);
    expect(late.lines).toBe(2);
    expect(rushAt({ ...rules, attackerTeamId: null }, events, 50)).toBeNull();
  });

  it('replay : un secteur rendu à la défense par l\'orga redevient à prendre, le front recule', () => {
    const rules = { attackerTeamId: '11111111-1111-4111-8111-111111111111', baseZoneId: null, sectors: [{ zoneId: 'a', withPrevious: false }, { zoneId: 'b', withPrevious: false }] };
    const ev = (type: string, at: number, payload: Record<string, unknown> = {}) => ({ type, occurredAt: new Date(at).toISOString(), payload });
    const events = [ev('rush_captured', 10, { zoneId: 'a', forced: true }), ev('rush_returned', 20, { zoneId: 'a', forced: true })];
    expect(rushAt(rules, events, 15)!.active).toEqual(['b']);
    const back = rushAt(rules, events, 25)!;
    expect(back.active).toEqual(['a']);
    expect(back.sectors[0]!.capturedAt).toBeNull();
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
