import { describe, expect, it } from 'vitest';
import { activationRefusal, circlesOverlap, isQuickMessage, jammedBy, JAMMABLE_PERKS, mapJammedAt, perkAudienceTeams, perkParams, perkPhase, perkRadius, perkTiming, readyAt } from '../perks.js';
import { memberVisibleTo } from '../replay.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('paramètres', () => {
  it('valeurs par défaut et rayon', () => {
    expect(perkParams('drone', {})).toMatchObject({ diameter: 150, durationSec: 180, refreshSec: 10, arrivalSec: 20, iconVisibility: { mode: 'own' } });
    expect(perkRadius('drone', { diameter: 200 })).toBe(100);
    expect(perkRadius('jammer', {})).toBe(100);
  });
});

describe('conditions de lancement', () => {
  const grant = { uses: 2, allowedLevels: [2, 3, 4], cooldownSec: 60 };
  it('grade, quota, cooldown', () => {
    expect(activationRefusal(grant, 5, 0, null, 0)).toBe('LEVEL');
    expect(activationRefusal(grant, 4, 2, null, 0)).toBe('QUOTA');
    expect(activationRefusal(grant, 4, 1, 1000, 30_000)).toBe('COOLDOWN');
    expect(activationRefusal(grant, 4, 1, 1000, 61_000)).toBeNull();
    expect(activationRefusal({ ...grant, uses: null }, 2, 99, null, 0)).toBeNull();
  });
  it('fin du cooldown', () => {
    expect(readyAt(60, 1000, 30_000)).toBe(61_000);
    expect(readyAt(60, 1000, 70_000)).toBeNull();
    expect(readyAt(60, null, 0)).toBeNull();
  });
});

describe('phases', () => {
  const a = { startsAt: '2026-01-01T00:00:20Z', endsAt: '2026-01-01T00:03:20Z', neutralizedAt: null, cancelledAt: null };
  it('en route, actif, neutralisé, terminé', () => {
    expect(perkPhase(a, Date.parse('2026-01-01T00:00:10Z'))).toBe('inbound');
    expect(perkPhase(a, Date.parse('2026-01-01T00:01:00Z'))).toBe('active');
    expect(perkPhase({ ...a, neutralizedAt: '2026-01-01T00:01:00Z' }, Date.parse('2026-01-01T00:02:00Z'))).toBe('neutralized');
    expect(perkPhase(a, Date.parse('2026-01-01T00:03:20Z'))).toBe('over');
  });
});

describe('brouillage', () => {
  // ~0.001° de longitude ≈ 76 m à 47° N.
  const drone = { teamId: A, center: [2.0, 47.0] as const, radius: 75 };
  it('cercles qui se recoupent ou non', () => {
    expect(circlesOverlap(drone, { center: [2.002, 47.0], radius: 100 })).toBe(true); // 152 m < 175
    expect(circlesOverlap(drone, { center: [2.004, 47.0], radius: 100 })).toBe(false); // 304 m
  });
  it('seul un brouilleur adverse neutralise', () => {
    expect(jammedBy(drone, [{ teamId: A, center: [2.0, 47.0], radius: 100 }])).toBeNull();
    expect(jammedBy(drone, [{ teamId: B, center: [2.001, 47.0], radius: 100 }])).not.toBeNull();
  });
});

describe('qui voit le perk', () => {
  it('drone selon le réglage, brouilleur : l\'équipe lanceuse', () => {
    expect(perkAudienceTeams({ perkId: 'drone', teamId: A, params: {} }, [A, B, C])).toEqual([A]);
    expect(perkAudienceTeams({ perkId: 'drone', teamId: A, params: { iconVisibility: { mode: 'all' } } }, [A, B, C])).toEqual([A, B, C]);
    expect(perkAudienceTeams({ perkId: 'drone', teamId: A, params: { iconVisibility: { mode: 'teams', teamIds: [C] } } }, [A, B, C])).toEqual([A, C]);
    expect(perkAudienceTeams({ perkId: 'jammer', teamId: A, params: {} }, [A, B])).toEqual([A]);
  });
});

describe('satellite et brouillage de carte (D61)', () => {
  it('satellite : toute la carte, valeurs par défaut', () => {
    expect(perkParams('satellite', {})).toEqual({ durationSec: 60, refreshSec: 15, arrivalSec: 30 });
    expect(perkRadius('satellite', {})).toBe(0);
    expect(perkTiming('satellite', {})).toEqual({ arrivalSec: 30, durationSec: 60 });
    expect(perkTiming('jammer', { durationSec: 90 })).toEqual({ arrivalSec: 0, durationSec: 90 });
    expect(perkAudienceTeams({ perkId: 'satellite', teamId: A, params: {} }, [A, B])).toEqual([A]);
  });

  it('la carte n\'est brouillée que par un brouilleur adverse réglé pour', () => {
    const at = [2.4, 47.08] as const;
    const jam = (teamId: string, jamMap: boolean) => ({ teamId, center: [2.4, 47.08] as const, radius: 100, params: { jamMap } });
    expect(mapJammedAt(A, at, [jam(B, true)])).not.toBeNull();
    expect(mapJammedAt(A, at, [jam(B, false)])).toBeNull();
    expect(mapJammedAt(A, at, [jam(A, true)])).toBeNull();
    expect(mapJammedAt(A, [2.43, 47.08], [jam(B, true)])).toBeNull();
  });

  it('replay : un satellite révèle les ennemis partout', () => {
    const sat = { id: A, gameId: A, perkId: 'satellite', teamId: A, launchedBy: null, center: [0, 0], radius: 0, params: {}, createdAt: '2026-01-01T00:00:00Z', startsAt: '2026-01-01T00:00:30Z', endsAt: '2026-01-01T00:01:30Z', neutralizedAt: null, cancelledAt: null } as const;
    const far = { lon: 10, lat: 50 };
    expect(memberVisibleTo(A, { teamId: B }, far, [sat as never], Date.parse('2026-01-01T00:01:00Z'))).toBe(true);
    expect(memberVisibleTo(A, { teamId: B }, far, [sat as never], Date.parse('2026-01-01T00:00:10Z'))).toBe(false);
    expect(memberVisibleTo(B, { teamId: C }, far, [sat as never], Date.parse('2026-01-01T00:01:00Z'))).toBe(false);
  });

  it('interception radio : rayon, durée, brouillable, messages rapides reconnus', () => {
    expect(perkParams('radioIntercept', {})).toEqual({ radius: 150, durationSec: 300 });
    expect(perkRadius('radioIntercept', { radius: 80 })).toBe(80);
    expect(perkTiming('radioIntercept', { durationSec: 60 })).toEqual({ arrivalSec: 0, durationSec: 60 });
    expect(JAMMABLE_PERKS).toContain('radioIntercept');
    const quick = ['Contact !', 'Besoin médic'];
    expect(isQuickMessage('  Contact ! ', quick)).toBe(true);
    expect(isQuickMessage('Contact ! au nord', quick)).toBe(false);
    expect(isQuickMessage('Contact !', [])).toBe(false);
  });
});
