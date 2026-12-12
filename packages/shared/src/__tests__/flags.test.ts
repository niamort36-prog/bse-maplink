import { describe, expect, it } from 'vitest';
import { captureProgressAt, captureRefusal, captureStep, flagCodeFromText, flagRulesOf, flagsAt, conditionsFor, holdRate, captureBonusOf, leader, victoryCheck, DEFAULT_FLAG_RULES, prerequisitesCycle, prerequisitesLoop, prerequisitesMet, type Flag } from '../flags.js';
import { markerKind } from '../replay.js';
import { perkAudienceTeams, perkRadius, perkTiming } from '../perks.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const F1 = '00000000-0000-4000-8000-000000000001';
const F2 = '00000000-0000-4000-8000-000000000002';
const F3 = '00000000-0000-4000-8000-000000000003';

describe('capture de drapeau (D71)', () => {
  const owners = new Map<string, string | null>([[F1, A], [F2, B], [F3, null]]);
  const ownerOf = (id: string) => owners.get(id);
  const flag = (over: Partial<{ ownerTeamId: string | null; orgaLocked: boolean; flagIds: string[]; mode: 'all' | 'any' }> = {}) => ({
    ownerTeamId: over.ownerTeamId ?? null,
    orgaLocked: over.orgaLocked ?? false,
    prerequisites: { flagIds: over.flagIds ?? [], mode: over.mode ?? 'all' },
  });

  it('neutre ou adverse : capturable ; déjà à soi : non', () => {
    expect(captureRefusal(flag(), A, ownerOf, false)).toBeNull();
    expect(captureRefusal(flag({ ownerTeamId: B }), A, ownerOf, false)).toBeNull();
    expect(captureRefusal(flag({ ownerTeamId: A }), A, ownerOf, false)).toBe('FLAG_OWN');
  });

  it("verrou de l'orga ou du perk", () => {
    expect(captureRefusal(flag({ orgaLocked: true }), A, ownerOf, false)).toBe('FLAG_LOCKED');
    expect(captureRefusal(flag({ ownerTeamId: B }), A, ownerOf, true)).toBe('FLAG_LOCKED');
  });

  it('conditions : tous les drapeaux précédents, ou l\'un d\'eux', () => {
    expect(prerequisitesMet(flag({ flagIds: [F1, F2] }), A, ownerOf)).toBe(false);
    expect(prerequisitesMet(flag({ flagIds: [F1, F2], mode: 'any' }), A, ownerOf)).toBe(true);
    expect(prerequisitesMet(flag({ flagIds: [F1] }), A, ownerOf)).toBe(true);
    expect(captureRefusal(flag({ flagIds: [F3] }), A, ownerOf, false)).toBe('FLAG_PREREQUISITES');
    // Un drapeau supprimé depuis ne bloque plus personne.
    expect(prerequisitesMet(flag({ flagIds: ['00000000-0000-4000-8000-0000000000ff'] }), A, ownerOf)).toBe(true);
  });

  it("conditions propres à une équipe : chaque camp a son chemin (D75)", () => {
    // Bleu (A) doit tenir F1 et F2 ; Rouge (B) seulement F3 ; les autres suivent les conditions communes.
    const F4 = '00000000-0000-4000-8000-000000000004';
    const own = new Map<string, string | null>([[F1, A], [F2, null], [F3, B], [F4, null]]);
    const of = (id: string) => own.get(id);
    const middle = {
      ownerTeamId: null,
      orgaLocked: false,
      prerequisites: { flagIds: [F4], mode: 'all' as const, byTeam: { [A]: { flagIds: [F1, F2], mode: 'all' as const }, [B]: { flagIds: [F3], mode: 'all' as const } } },
    };
    expect(prerequisitesMet(middle, A, of)).toBe(false);
    expect(prerequisitesMet(middle, B, of)).toBe(true);
    own.set(F2, A);
    expect(captureRefusal(middle, A, of, false)).toBeNull();
    // Une troisième équipe suit les conditions communes (F4).
    expect(prerequisitesMet(middle, '00000000-0000-4000-8000-00000000000c', of)).toBe(false);
    expect(conditionsFor(middle.prerequisites, null).flagIds).toEqual([F4]);
  });

  it('boucles cherchées équipe par équipe (D75)', () => {
    // Bleu : F2 après F1 ; Rouge : F1 après F2. Pas de boucle : chacun va dans son sens.
    const flags = [
      { id: F1, prerequisites: { flagIds: [], mode: 'all' as const, byTeam: { [B]: { flagIds: [F2], mode: 'all' as const } } } },
      { id: F2, prerequisites: { flagIds: [], mode: 'all' as const, byTeam: { [A]: { flagIds: [F1], mode: 'all' as const } } } },
    ];
    expect(prerequisitesLoop(flags)).toBe(false);
    // Pour Bleu, F1 demande aussi F2 : boucle.
    flags[0]!.prerequisites.byTeam[A] = { flagIds: [F2], mode: 'all' };
    expect(prerequisitesLoop(flags)).toBe(true);
  });

  it('refuse une boucle de conditions', () => {
    const all = new Map([[F1, [F2]], [F2, [F3]], [F3, []]]);
    expect(prerequisitesCycle(F3, [F1], all)).toBe(true);
    expect(prerequisitesCycle(F3, [], all)).toBe(false);
    expect(prerequisitesCycle(F1, [F2], all)).toBe(false);
  });

  it('lit le code dans un lien de QR ou tapé à la main', () => {
    expect(flagCodeFromText('https://exemple.fr/bse/f/ab3cd4ef5g')).toBe('AB3CD4EF5G');
    expect(flagCodeFromText(' AB3C-D4EF-5G ')).toBe('AB3CD4EF5G');
    expect(flagCodeFromText('https://exemple.fr/join/xyz.abc')).toBeNull();
  });

  it('replay : état des drapeaux à un instant', () => {
    const f = (owner: string | null) => ({ id: F1, gameId: A, name: 'Alpha', position: [2, 47], ownerTeamId: owner, orgaLocked: false, prerequisites: { flagIds: [], mode: 'all' }, tagId: null, hasQr: true, capturedAt: null, updatedAt: '' }) as Flag;
    const v = [
      { flagId: F1, at: '2026-01-01T10:00:00Z', flag: f(null) },
      { flagId: F1, at: '2026-01-01T10:30:00Z', flag: f(A) },
      { flagId: F1, at: '2026-01-01T11:00:00Z', flag: null },
    ];
    expect(flagsAt(v, Date.parse('2026-01-01T09:00:00Z'))).toEqual([]);
    expect(flagsAt(v, Date.parse('2026-01-01T10:10:00Z'))[0]!.ownerTeamId).toBeNull();
    expect(flagsAt(v, Date.parse('2026-01-01T10:40:00Z'))[0]!.ownerTeamId).toBe(A);
    expect(flagsAt(v, Date.parse('2026-01-01T11:10:00Z'))).toEqual([]);
    expect(markerKind({ type: 'flag_captured', isKeyEvent: true })).toBe('flag');
  });

  it('perks de drapeau : durée, rayon, le verrou se voit de tous', () => {
    expect(perkTiming('flagLock', {})).toEqual({ arrivalSec: 0, durationSec: 300 });
    expect(perkRadius('flagAlarm', { radius: 80 })).toBe(80);
    expect(perkRadius('flagLock', {})).toBe(0);
    expect(perkAudienceTeams({ perkId: 'flagLock', teamId: A, params: {} }, [A, B])).toEqual([A, B]);
    expect(perkAudienceTeams({ perkId: 'flagAlarm', teamId: A, params: {} }, [A, B])).toEqual([A]);
  });
});

describe('délai de capture (D72)', () => {
  it('règles par défaut si absentes ou invalides', () => {
    expect(flagRulesOf(undefined).captureDelay.enabled).toBe(false);
    expect(flagRulesOf({ captureLevels: [] }).captureLevels).toEqual([2, 3, 4, 5]);
    expect(flagRulesOf({ captureDelay: { enabled: true } }).captureDelay).toEqual({ enabled: true, durationSec: 60, diameter: 30 });
  });

  it('progression arrêtée en pause, qui court sinon', () => {
    const at = '2026-01-01T00:00:00.000Z';
    const t = Date.parse(at);
    expect(captureProgressAt({ progressMs: 1000, durationMs: 10_000, paused: null, at }, t + 2000)).toBe(3000);
    expect(captureProgressAt({ progressMs: 1000, durationMs: 10_000, paused: 'contested', at }, t + 2000)).toBe(1000);
    expect(captureProgressAt({ progressMs: 9000, durationMs: 10_000, paused: null, at }, t + 5000)).toBe(10_000);
  });

  it('sortir annule, verrou et ennemi suspendent', () => {
    const base = { gameStatus: 'running', locked: false, capturerInside: true as boolean | null, enemiesInside: 0 };
    expect(captureStep(base)).toEqual({ paused: null });
    expect(captureStep({ ...base, capturerInside: false })).toEqual({ cancel: 'left' });
    expect(captureStep({ ...base, locked: true })).toEqual({ paused: 'locked' });
    expect(captureStep({ ...base, locked: true, capturerInside: false })).toEqual({ cancel: 'left' });
    expect(captureStep({ ...base, enemiesInside: 2 })).toEqual({ paused: 'contested' });
    expect(captureStep({ ...base, capturerInside: null })).toEqual({ paused: 'signal' });
    expect(captureStep({ ...base, gameStatus: 'paused' })).toEqual({ paused: 'game' });
    expect(captureStep({ ...base, gameStatus: 'ended' })).toEqual({ cancel: 'game' });
  });
});

describe('score de la capture de drapeaux (D76)', () => {
  const rules = { ...DEFAULT_FLAG_RULES.scoring, enabled: true, holdPointsPerMin: 2 };
  const flags = [{ ownerTeamId: A, value: 3 }, { ownerTeamId: A, value: 1 }, { ownerTeamId: B, value: 5 }, { ownerTeamId: null, value: 1 }];

  it('points de tenue par drapeau tenu, multipliés par la valeur si activée', () => {
    expect(holdRate(flags, A, rules)).toBe(4);
    expect(holdRate(flags, A, { ...rules, useFlagValues: true })).toBe(8);
    expect(holdRate(flags, B, { ...rules, useFlagValues: true })).toBe(10);
    expect(captureBonusOf({ value: 3 }, { ...rules, captureBonus: 10, useFlagValues: true })).toBe(30);
    expect(captureBonusOf({ value: 3 }, rules)).toBe(0);
  });

  it('victoire : tous les drapeaux, score atteint, temps écoulé (égalité possible)', () => {
    const scores = [{ teamId: A, points: 40.2 }, { teamId: B, points: 40.9 }];
    expect(leader(scores)).toBeNull();
    expect(victoryCheck({ rules, scores, flags, playedMs: 0 })).toBeNull();
    expect(victoryCheck({ rules: { ...rules, allFlagsWin: true }, scores, flags: [{ ownerTeamId: B }, { ownerTeamId: B }], playedMs: 0 })).toEqual({ teamId: B, reason: 'allFlags' });
    expect(victoryCheck({ rules: { ...rules, target: 40 }, scores: [{ teamId: A, points: 45 }, { teamId: B, points: 41 }], flags, playedMs: 0 })).toEqual({ teamId: A, reason: 'target' });
    expect(victoryCheck({ rules: { ...rules, timeLimitMin: 1 }, scores, flags, playedMs: 59_999 })).toBeNull();
    expect(victoryCheck({ rules: { ...rules, timeLimitMin: 1 }, scores, flags, playedMs: 60_000 })).toEqual({ teamId: null, reason: 'time' });
  });
});
