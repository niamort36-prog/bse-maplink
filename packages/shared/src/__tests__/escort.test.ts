import { describe, expect, it } from 'vitest';
import { advanceEscort, eligibleSteps, escortRulesOf } from '../escort.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const F = '00000000-0000-4000-8000-00000000000f';
const steps = [{ zoneId: A, holdSec: 10, alertEnemies: true }, { zoneId: B, holdSec: 0, alertEnemies: false }, { zoneId: F, holdSec: 5, alertEnemies: true }];
const empty = { progress: {}, done: [], inside: [] };

describe('escorte (D77)', () => {
  it("étapes admissibles : la suivante dans l'ordre, ou toutes ; l'arrivée en dernier", () => {
    expect(eligibleSteps(steps, new Set(), true)).toEqual([A]);
    expect(eligibleSteps(steps, new Set(), false)).toEqual([A, B]);
    expect(eligibleSteps(steps, new Set([A, B]), true)).toEqual([F]);
    expect(eligibleSteps(steps, new Set([A, B, F]), true)).toEqual([]);
    expect(eligibleSteps([{ zoneId: F }], new Set(), true)).toEqual([F]);
  });

  it("le temps s'ajoute dans la zone, s'arrête dehors, reprend au retour", () => {
    const base = { steps, ordered: true, canProgress: true };
    let r = advanceEscort(empty, { ...base, insideZoneIds: [A], dtMs: 4000 });
    expect(r.entered).toEqual([A]);
    expect(r.next.progress[A]).toBe(4000);
    r = advanceEscort(r.next, { ...base, insideZoneIds: [], dtMs: 30_000 });
    expect(r.next.progress[A]).toBe(4000);
    expect(r.current).toBeNull();
    r = advanceEscort(r.next, { ...base, insideZoneIds: [A], dtMs: 6000 });
    expect(r.entered).toEqual([A]);
    expect(r.completed).toEqual([A]);
    // Touché : présent mais rien ne compte.
    r = advanceEscort(r.next, { ...base, insideZoneIds: [B], dtMs: 1000, canProgress: false });
    expect(r.completed).toEqual([]);
    expect(r.current).toBe(B);
    // Position perdue : on garde où il était, sans nouvelle entrée.
    const lost = advanceEscort(r.next, { ...base, insideZoneIds: null, dtMs: 1000 });
    expect(lost.next.inside).toEqual([B]);
    expect(lost.entered).toEqual([]);
  });

  it("l'arrivée gagne ; des règles abîmées retombent sur les valeurs par défaut", () => {
    const r = advanceEscort({ progress: {}, done: [A, B], inside: [] }, { steps, ordered: true, canProgress: true, insideZoneIds: [F], dtMs: 5000 });
    expect(r.arrived).toBe(true);
    expect(escortRulesOf({ steps: 'n\'importe quoi' })).toMatchObject({ steps: [], ordered: true, vipMembershipId: null });
  });
});
