import { brRulesSchema, commandStateSchema, type BrState, type EscortState, type RushState } from '@bse/shared';
import { destination } from '@web/objects/geometry';
import { describe, expect, it } from 'vitest';
import { goalProblem } from '../actions';
import { limitsOf } from '../limits';
import { brOut, brProblem, contactEye, flagGuard, flagIssue, howTo, modeLines, NO_MODE, perkLines, perkProblem, perkRuns, reached, rushEvents, setback, targetOf, targetProblem } from '../mode';
import { progress, type MissionPlan } from '../plan';
import { buildSummary, Refs } from '../summary';
import { ago, CENTER, flag, flagState, grant, member, NOW, state, TEAM, uuid, zone } from './helpers';

const FOE = uuid(9);
const MIN = 60_000;
const lines = (s: ReturnType<typeof state>) => modeLines(s, new Refs(), new Map(), NOW).join('\n');

describe('capture de drapeaux', () => {
  const chain = () => [flag(1, CENTER, TEAM, { name: 'Pont' }), flag(2, CENTER, FOE, { name: 'Moulin' }), flag(3, CENTER, FOE, { name: 'Fort', prerequisites: { flagIds: [uuid(602)], mode: 'all', byTeam: {} } })];

  it('dit ce qui est prenable, et pourquoi le reste ne l\'est pas', () => {
    const s = state({ flags: chain(), mode: { ...NO_MODE, flags: flagState() } });
    expect(s.flags.map((f) => flagIssue(s, f, NOW))).toEqual(['déjà à nous', null, 'il faut d\'abord tenir « Moulin »']);
    expect(flagIssue(s, flag(4, CENTER, null, { hasQr: false }), NOW)).toContain('sans QR');
    expect(targetOf(s, uuid(602), uuid(50), NOW)).toEqual({ kind: 'flag', id: uuid(602) });
    expect(targetOf(s, uuid(603), uuid(50), NOW)).toBeNull();
    expect(targetProblem(s, uuid(603), uuid(50), NOW)).toContain('tenir « Moulin »');
    const text = buildSummary(s, limitsOf([], null), new Refs(), new Map(), NOW).text;
    expect(text).toMatch(/Moulin : à l'ennemi, PRENABLE maintenant, ouvre la prise de « Fort »/);
    expect(text).toMatch(/Pont : à nous, à DÉFENDRE/);
  });

  it('respecte le grade et le délai, et lit le score', () => {
    const rules = { captureLevels: [2, 3], captureDelay: { enabled: true, durationSec: 60, diameter: 30 }, scoring: { enabled: true, target: 100 } };
    const s = state({ flags: chain(), mode: { ...NO_MODE, flags: flagState(rules, { enabled: true, scores: [{ teamId: TEAM, points: 10 }, { teamId: FOE, points: 40 }] }) } });
    expect(targetProblem(s, uuid(602), uuid(50), NOW)).toContain('grade');
    expect(howTo(s, { kind: 'flag', id: uuid(602) })).toContain('moins de 15 m pendant 60 s');
    expect(lines(s)).toMatch(/nous 10 \(\+1\/min\), l'ennemi 40 \(\+2\/min\)\. À ce rythme nous perdons/);
  });

  it('un drapeau pris par l\'ennemi depuis le plan le rend caduc', () => {
    const s = state({ flags: [flag(1, CENTER, FOE, { capturedAt: ago(2) })] });
    expect(setback(s, NOW - 5 * MIN)).toContain('Drapeau1');
    expect(setback(s, NOW - MIN)).toBeNull();
  });

  it('l\'étape attend la prise, puis renonce', () => {
    const target = { kind: 'flag' as const, id: uuid(602) };
    const plan = (): MissionPlan => ({ objective: 'x', madeAt: NOW, step: 0, steps: [{ goal: 'g', holdMs: MIN, startedAt: NOW, orders: [], doneAt: null, tasks: [{ unitId: uuid(50), unitName: 'Alpha', text: 't', at: CENTER, where: null, arrivedAt: NOW, target }] }] });
    const s = state({ flags: chain() });
    expect(progress(plan(), s, NOW + 5 * MIN)).toBe('going');
    expect(progress(plan(), s, NOW + 9 * MIN)).toBe('stuck');
    expect(progress(plan(), { ...s, flags: [flag(2, CENTER, TEAM)] }, NOW + 2 * MIN)).toBe('done');
  });
});

describe('Ruée et escorte', () => {
  const rush = (attackerTeamId: string, extra: Partial<RushState> = {}): RushState => ({
    enabled: true, attackerTeamId, baseZoneId: null, frontZoneId: null, frontFill: 0, active: [uuid(201)], line: 0, lines: 2, playedMs: 0, timeLimitMin: 30, victory: null, at: ago(0),
    sectors: [1, 2].map((n) => ({ zoneId: uuid(200 + n), line: n - 1, capturedAt: null, progress: n === 1 ? 0.4 : 0, contested: false, counts: null })), ...extra,
  });
  const zones = [zone(1, 'objective', CENTER), zone(2, 'objective', CENTER)];

  it('Ruée : attaque ou défense, secteur actif, perte annoncée', () => {
    const attack = state({ zones, mode: { ...NO_MODE, rush: rush(TEAM) } });
    expect(lines(attack)).toMatch(/NOUS ATTAQUONS[^]*Secteur à PRENDRE maintenant : Z1 « Zone1 », barre à 40 %[^]*Ensuite : Z2/);
    expect(targetOf(attack, uuid(201), uuid(50), NOW)).toEqual({ kind: 'sector', id: uuid(201) });
    expect(targetOf(attack, uuid(202), uuid(50), NOW)).toBeNull();
    const defend = state({ zones, mode: { ...NO_MODE, rush: rush(FOE) } });
    expect(lines(defend)).toContain('NOUS DÉFENDONS');
    const now = rush(FOE);
    now.sectors[0] = { ...now.sectors[0]!, capturedAt: ago(0), progress: 1 };
    expect(rushEvents(defend, now).map((e) => e.text).join()).toContain('perdu pour de bon');
    expect(setback({ ...defend, mode: { ...NO_MODE, rush: now } }, NOW - MIN)).toContain('Zone1');
  });

  it('escorte : l\'escorté compte seul, et l\'ennemi ne sait pas qui c\'est', () => {
    const escort = (attackerTeamId: string, vip: EscortState['vip']): EscortState => ({ enabled: true, attackerTeamId, vip, ordered: true, current: null, paused: null, playedMs: 0, timeLimitMin: null, victory: null, at: ago(0), steps: [{ zoneId: uuid(201), holdMs: 30_000, alertEnemies: true, done: false, progressMs: 0 }, { zoneId: uuid(202), holdMs: 0, alertEnemies: true, done: false, progressMs: 0 }] });
    const ours = state({ zones, mode: { ...NO_MODE, escort: escort(TEAM, { membershipId: uuid(101), name: 'Joueur1' }) } });
    expect(lines(ours)).toMatch(/« Joueur1 » \(dans U1 Alpha\)[^]*« Zone1 » : À FAIRE, y rester 30 s/);
    const t = targetOf(ours, uuid(201), uuid(50), NOW)!;
    expect(reached(ours, t)).toBe(false);
    expect(targetOf(ours, uuid(201), uuid(51), NOW)).toBeNull();
    expect(lines(state({ zones, mode: { ...NO_MODE, escort: escort(FOE, null) } }))).toContain('Vous ne savez pas qui');
  });
});

describe('Battle Royale', () => {
  const br = (playedMin: number, extra: Partial<BrState> = {}): BrState => ({
    enabled: true, rules: brRulesSchema.parse({ center: CENTER, startRadiusM: 500, endRadiusM: 100, phases: 1, drift: false, startDelayMin: 5, shrinkMin: 2 }), defaultCenter: null, grid: null, seed: 1, playedMs: playedMin * MIN, running: false,
    sides: 2, aliveSides: 2, alivePlayers: 8, members: null, me: null, victory: null, at: ago(0), ...extra,
  });
  it('n\'envoie personne hors de la zone, ni là où elle va se fermer', () => {
    const at = (min: number, m: number) => brProblem(state({ mode: { ...NO_MODE, br: br(min) } }), destination(CENTER, 90, m), NOW);
    expect(at(0, 300)).toBeNull();
    expect(at(0, 600)).toContain('hors de la zone');
    expect(at(3, 300)).toContain('bientôt');
    expect(at(3, 80)).toBeNull();
    expect(lines(state({ mode: { ...NO_MODE, br: br(3) } }))).toMatch(/Prochain : 100 m autour de Z1/);
  });
  it('se déclare hors jeu quand tous ses hommes le sont, pas avant', () => {
    const live = state().live!;
    const me = member(0, { membershipId: state().profile.membershipId });
    const s = (status: 'alive' | 'out') => state({ mode: { ...NO_MODE, br: br(1) }, live: { ...live, members: [me, member(1, { status: 'out' }), member(2, { status })] } });
    expect(brOut(s('alive'))).toBe(false);
    expect(brOut(s('out'))).toBe(true);
    expect(brOut(state({ ...s('out'), mode: NO_MODE }))).toBe(false);
  });
});

describe('perks', () => {
  const s = (points: number, g = grant('drone')) =>
    state({ mode: { ...NO_MODE, perks: { grants: [g], activations: [] }, command: commandStateSchema.parse({ enabled: true, costs: { drone: 30 }, spendLevels: [2], balances: [{ teamId: TEAM, points }], ledger: [] }) } });
  it('prix, stock, attente et grade', () => {
    expect(perkProblem(s(30), 'drone', NOW)).toBeNull();
    expect(perkProblem(s(29), 'drone', NOW)).toContain('30 points');
    expect(perkProblem(s(90, grant('drone', { used: 2 })), 'drone', NOW)).toContain('épuisé');
    expect(perkProblem(s(90, grant('drone', { cooldownSec: 300, readyAt: new Date(NOW + 2 * MIN).toISOString() })), 'drone', NOW)).toBe('prêt dans 2 min');
    expect(perkProblem(s(90, grant('drone', { allowedLevels: [3] })), 'drone', NOW)).toContain('capitaine');
    expect(perkProblem(s(90), 'satellite', NOW)).toContain('non accordé');
    expect(perkProblem(s(90, grant('flagLock')), 'flagLock', NOW)).toContain('aucun drapeau');
    expect(perkLines(s(30), NOW, new Refs()).join('\n')).toMatch(/Points de commandement : 30[^]*prix 30, reste 2 sur 2, DISPONIBLE/);
  });
});

describe('garde des drapeaux et perks dans tous les modes', () => {
  const live = state().live!;
  const far = { ...live, members: [member(1, { position: { ...member(1).position!, lon: CENTER[0] + 0.01 } })] };
  const s = (points: number, extra: Partial<ReturnType<typeof state>> = {}) =>
    state({ live: far, flags: [flag(1, CENTER, TEAM, { name: 'Pont' })], mode: { ...NO_MODE, flags: flagState(), perks: { grants: [grant('flagLock'), grant('flagAlarm', { id: uuid(701) })], activations: [] }, command: commandStateSchema.parse({ enabled: true, costs: { flagLock: 25, flagAlarm: 10 }, spendLevels: [2], balances: [{ teamId: TEAM, points }], ledger: [] }) }, ...extra });
  it('alarme sur un drapeau sans garde, en gardant de quoi le verrouiller', () => {
    expect(flagGuard(s(35), [], new Set(), NOW)?.perk).toBe('flagAlarm');
    expect(flagGuard(s(34), [], new Set(), NOW)).toBeNull();
    const kept = { ...far, members: [member(1, { position: { ...member(1).position!, lon: CENTER[0], lat: CENTER[1] } })] };
    expect(flagGuard(s(35, { live: kept }), [], new Set(), NOW)).toBeNull();
  });
  it('verrou dès qu\'il est menacé : alarme, ennemi tout près, prise en cours', () => {
    expect(flagGuard(s(25), [], new Set([uuid(601)]), NOW)).toMatchObject({ perk: 'flagLock', why: 'son alarme a sonné' });
    expect(flagGuard(s(25), [destination(CENTER, 0, 80)], new Set(), NOW)?.perk).toBe('flagLock');
    expect(flagGuard(s(25), [destination(CENTER, 0, 300)], new Set(), NOW)).toBeNull();
    expect(flagGuard(s(25, { flags: [flag(1, CENTER, FOE)] }), [CENTER], new Set(), NOW)).toBeNull();
  });
  it('drone sur un contact frais, dans tous les modes', () => {
    const r = (at: number) => ({ id: uuid(810), byId: uuid(101), by: 'Joueur1', what: 'Homme armé', text: '', hostile: true, at, p: CENTER, distanceM: 50, bearingDeg: 0 }) as never;
    const s = (at: number, perk: 'drone' | 'jammer' = 'drone') => state({ reports: [r(at)], mode: { ...NO_MODE, perks: { grants: [grant(perk)], activations: [] } } });
    expect(contactEye(s(NOW - MIN), NOW)).toEqual({ at: CENTER, by: 'Joueur1' });
    expect(contactEye(s(NOW - 3 * MIN), NOW)).toBeNull();
    expect(contactEye(s(NOW, 'jammer'), NOW)).toBeNull();
  });
  it('ne paie pas deux fois le même perk au même endroit', () => {
    const run = (perkId: 'drone' | 'flagLock', flagId: string | null) => ({ id: uuid(820), gameId: uuid(1), perkId, teamId: TEAM, launchedBy: 'x', center: CENTER, radius: 75, params: {}, createdAt: ago(1), flagId, startsAt: ago(1), endsAt: ago(-3), neutralizedAt: null, cancelledAt: null }) as never;
    const s = (a: never) => state({ mode: { ...NO_MODE, perks: { grants: [], activations: [a] } } });
    expect(perkRuns(s(run('drone', null)), 'drone', destination(CENTER, 0, 40), null, NOW)).toBe(true);
    expect(perkRuns(s(run('drone', null)), 'drone', destination(CENTER, 0, 200), null, NOW)).toBe(false);
    expect(perkRuns(s(run('flagLock', uuid(601))), 'flagLock', CENTER, uuid(601), NOW)).toBe(true);
    expect(perkRuns(s(run('flagLock', uuid(601))), 'flagLock', CENTER, uuid(602), NOW)).toBe(false);
  });
  it('dit où servir un perk en Ruée, et sans aucun mode', () => {
    const perks = { grants: [grant('drone'), grant('radioIntercept', { id: uuid(702) })], activations: [] };
    const report = { id: uuid(810), byId: uuid(101), by: 'Joueur1', what: 'Homme armé', text: '', hostile: true, at: NOW, p: CENTER, distanceM: 50, bearingDeg: 0 } as never;
    expect(perkLines(state({ reports: [report], mode: { ...NO_MODE, perks } }), NOW, new Refs()).join()).toMatch(/drone sur S1[^]*interception radio sur S1/);
    const rush = { enabled: true, attackerTeamId: TEAM, active: [uuid(201)], line: 0, sectors: [] } as never;
    expect(perkLines(state({ zones: [zone(1, 'objective', CENTER)], mode: { ...NO_MODE, rush, perks } }), NOW, new Refs()).join()).toContain('drone sur Z1 « Zone1 », secteur en jeu');
  });
});

describe('zone de combat choisie par l\'orga', () => {
  it('borne les envois, sauf vers une réapparition, et disparaît avec la zone', () => {
    const base = zone(3, 'respawn', destination(CENTER, 90, 400));
    const zones = [zone(1, 'objective', CENTER, { name: 'Secteur bleu' }), base];
    const limits = limitsOf(zones, null, uuid(201));
    expect(limits.source).toBe('combat');
    const s = state({ zones });
    expect(goalProblem({ state: s, limits, now: NOW }, CENTER)).toBeNull();
    expect(goalProblem({ state: s, limits, now: NOW }, destination(CENTER, 0, 300))).toContain('« Secteur bleu »');
    expect(goalProblem({ state: s, limits, now: NOW }, destination(CENTER, 90, 400))).toBeNull();
    expect(limitsOf([base], null, uuid(201)).source).toBeNull();
    expect(limitsOf([base], null, base.id).source).toBeNull();
  });
});
