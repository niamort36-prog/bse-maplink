import { describe, expect, it } from 'vitest';
import { alertTargets, canSeeZone, renderZoneMessage, stepFence, triggerApplies, zoneInputSchema, zoneTriggerSchema } from '../zones.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const T3 = '33333333-3333-4333-8333-333333333333';
const P = '44444444-4444-4444-8444-444444444444';
const trig = (o: object = {}) => zoneTriggerSchema.parse({ id: '55555555-5555-4555-8555-555555555555', on: 'enter', ...o });
const square = { type: 'Polygon', coordinates: [[[2, 47], [2.01, 47], [2.01, 47.01], [2, 47.01], [2, 47]]] };

describe('visibilité des zones', () => {
  it('toutes, certaines équipes, orga seulement', () => {
    expect(canSeeZone({ kind: 'member', teamId: T1 }, { mode: 'all', teamIds: [] })).toBe(true);
    expect(canSeeZone({ kind: 'member', teamId: T1 }, { mode: 'teams', teamIds: [T2] })).toBe(false);
    expect(canSeeZone({ kind: 'member', teamId: T2 }, { mode: 'teams', teamIds: [T2] })).toBe(true);
    expect(canSeeZone({ kind: 'member', teamId: T1 }, { mode: 'orga', teamIds: [] })).toBe(false);
    expect(canSeeZone({ kind: 'orga' }, { mode: 'orga', teamIds: [] })).toBe(true);
  });
});

describe('schéma', () => {
  it('une ligne n\'a pas de déclencheur, un cercle a un rayon', () => {
    expect(zoneInputSchema.safeParse({ name: 'L', shape: 'line', geometry: { type: 'LineString', coordinates: [[2, 47], [2.1, 47]] }, triggers: [trig()] }).success).toBe(false);
    expect(zoneInputSchema.safeParse({ name: 'C', shape: 'circle', geometry: { type: 'Point', coordinates: [2, 47] } }).success).toBe(false);
    expect(zoneInputSchema.safeParse({ name: 'Z', shape: 'polygon', geometry: square, triggers: [trig()] }).success).toBe(true);
  });
});

describe('déclencheurs', () => {
  it('qui déclenche', () => {
    expect(triggerApplies(trig(), { teamId: T1, level: 5 })).toBe(true);
    expect(triggerApplies(trig({ who: { mode: 'teams', teamIds: [T2] } }), { teamId: T1, level: 5 })).toBe(false);
    expect(triggerApplies(trig({ who: { mode: 'levels', levels: [2] } }), { teamId: T1, level: 2 })).toBe(true);
  });
  it('qui est alerté', () => {
    const t = trig({ alert: { orga: true, self: true, ownCommand: true, enemyTeams: true, membershipIds: [P] } });
    expect(alertTargets(t, { membershipId: 'moi', teamId: T1 }, [T1, T2, T3])).toEqual([
      { kind: 'orga' },
      { kind: 'player', membershipId: 'moi' },
      { kind: 'command', teamId: T1 },
      { kind: 'team', teamId: T2 },
      { kind: 'team', teamId: T3 },
      { kind: 'player', membershipId: P },
    ]);
  });
  it('message avec variables', () => {
    expect(renderZoneMessage('{joueur} ({equipe}) entre dans {zone} à {heure} {x}', { joueur: 'Falcon', equipe: 'Faucons', zone: 'Village', heure: '14:02' })).toBe(
      'Falcon (Faucons) entre dans Village à 14:02 {x}',
    );
  });
});

describe('anti-rebond', () => {
  it('le premier relevé apprend l\'état sans déclencher', () => {
    expect(stepFence(undefined, true, 0, 0).event).toBeNull();
  });
  it('sans délai : entrée puis sortie immédiates', () => {
    let s = stepFence(undefined, false, 0, 0).state;
    const a = stepFence(s, true, 1000, 0);
    expect(a.event).toBe('enter');
    s = a.state;
    expect(stepFence(s, false, 2000, 0).event).toBe('exit');
  });
  it('avec délai : il faut rester assez longtemps, un aller-retour annule', () => {
    let s = stepFence(undefined, false, 0, 10_000).state;
    let r = stepFence(s, true, 1000, 10_000);
    expect(r.event).toBeNull();
    r = stepFence(r.state, false, 5000, 10_000); // ressorti avant 10 s
    expect(r.event).toBeNull();
    r = stepFence(r.state, true, 6000, 10_000);
    r = stepFence(r.state, true, 12_000, 10_000);
    expect(r.event).toBeNull(); // 6 s seulement
    r = stepFence(r.state, true, 16_000, 10_000);
    expect(r.event).toBe('enter');
    s = r.state;
    expect(s.inside).toBe(true);
  });
});
