import { describe, expect, it } from 'vitest';
import { brAt, brCircles, brRulesOf, brSides, circleAt, distanceM, insideCircle, insideGrid, lockedCells, lockOrder } from '../br.js';
import { gridLayout } from '../grid.js';

const center: [number, number] = [2.35, 48.85];
const rules = brRulesOf({ startRadiusM: 500, endRadiusM: 50, phases: 3, shrinkMin: 2, holdMin: 3, startDelayMin: 5 });
const MIN = 60_000;

describe('Battle Royale : cercle (D99)', () => {
  it('chaque cercle tient entier dans le précédent, et la même graine donne les mêmes cercles', () => {
    const a = brCircles(rules, center, 42);
    expect(a.map((c) => Math.round(c.radius))).toEqual([500, 350, 200, 50]);
    for (let k = 1; k < a.length; k++) expect(distanceM(a[k - 1]!.center, a[k]!.center) + a[k]!.radius).toBeLessThanOrEqual(a[k - 1]!.radius + 0.01);
    expect(brCircles(rules, center, 42)).toEqual(a);
    expect(brCircles(rules, center, 43)).not.toEqual(a);
  });

  it('immobile pendant le délai, se resserre, attend, puis reste au rayon final', () => {
    expect(circleAt(rules, center, 1, 0)).toMatchObject({ shrinking: false, phase: 0, nextChangeMs: 5 * MIN });
    expect(circleAt(rules, center, 1, 0).current.radius).toBe(500);
    const mid = circleAt(rules, center, 1, 6 * MIN);
    expect(mid.shrinking).toBe(true);
    expect(Math.round(mid.current.radius)).toBe(425);
    expect(circleAt(rules, center, 1, 8 * MIN)).toMatchObject({ shrinking: false, phase: 1, nextChangeMs: 10 * MIN });
    const end = circleAt(rules, center, 1, 60 * MIN);
    expect(end).toMatchObject({ next: null, nextChangeMs: null, phase: 3 });
    expect(end.current.radius).toBe(50);
  });

  it('dedans ou dehors', () => {
    expect(insideCircle({ center, radius: 100 }, center[0], center[1] + 80 / 110_574)).toBe(true);
    expect(insideCircle({ center, radius: 100 }, center[0], center[1] + 120 / 110_574)).toBe(false);
  });
});

describe('Battle Royale : quadrillage (D99)', () => {
  // 4 × 4 carrés de 100 m.
  const ring: [number, number][] = [[2.35, 48.85], [2.35 + 399 / (111_320 * Math.cos((48.85 * Math.PI) / 180)), 48.85], [2.35 + 399 / (111_320 * Math.cos((48.85 * Math.PI) / 180)), 48.85 - 399 / 110_574], [2.35, 48.85 - 399 / 110_574], [2.35, 48.85]];
  const grid = { ring, size: 100 };
  const g = brRulesOf({ shape: 'grid', lockEveryMin: 2, cellsPerLock: 3, keepCells: 1, startDelayMin: 4 });

  it('un lot de carrés à chaque échéance, jamais les derniers', () => {
    expect(lockedCells(g, grid, 7, 3 * MIN).locked).toEqual([]);
    expect(lockedCells(g, grid, 7, 3 * MIN).nextChangeMs).toBe(4 * MIN);
    expect(lockedCells(g, grid, 7, 4 * MIN).locked).toHaveLength(3);
    expect(lockedCells(g, grid, 7, 7 * MIN).locked).toHaveLength(6);
    const end = lockedCells(g, grid, 7, 99 * MIN);
    expect(end.locked).toHaveLength(15);
    expect(end.next).toEqual([]);
    expect(end.nextChangeMs).toBeNull();
  });

  it('« des bords » : les coins tombent avant le dernier carré', () => {
    const layout = gridLayout(ring, 100);
    const { order, kept } = lockOrder(g, layout, 7);
    expect(order).toHaveLength(15);
    expect(kept).toHaveLength(1);
    expect(['B2', 'B3', 'C2', 'C3']).toContain(kept[0]);
    expect(order.slice(0, 2).every((c) => ['A1', 'A4', 'D1', 'D4'].includes(c))).toBe(true);
  });

  it('un carré verrouillé ou hors du quadrillage est hors zone', () => {
    const at = lockedCells(g, grid, 7, 4 * MIN);
    const layout = at.layout;
    const pointOf = (name: string) => {
      const col = name.charCodeAt(0) - 65;
      const row = Number(name.slice(1)) - 1;
      return [layout.west + (col + 0.5) * layout.dLon, layout.north - (row + 0.5) * layout.dLat] as const;
    };
    const locked = pointOf(at.locked[0]!);
    expect(insideGrid(at, locked[0], locked[1])).toBe(false);
    const kept = lockOrder(g, layout, 7).kept[0]!;
    expect(insideGrid(at, ...pointOf(kept))).toBe(true);
    expect(insideGrid(at, layout.west - 0.01, layout.north)).toBe(false);
  });
});

describe('Battle Royale : camps et replay (D99)', () => {
  const members = [
    { membershipId: 'a', teamId: 't1', eliminated: false },
    { membershipId: 'b', teamId: 't1', eliminated: true },
    { membershipId: 'c', teamId: 't2', eliminated: true },
  ];
  it('en équipe, une équipe reste en jeu tant qu\'un des siens l\'est ; en solo chacun compte', () => {
    expect(brSides(members, false)).toEqual({ sides: 2, alive: ['t1'] });
    expect(brSides(members, true)).toEqual({ sides: 3, alive: ['a'] });
  });

  it('le replay retrouve le temps de jeu (pauses comprises), les éliminés et la victoire', () => {
    const T = Date.parse('2026-12-18T10:00:00Z');
    const ev = (min: number, type: string, payload: Record<string, unknown> = {}) => ({ type, occurredAt: new Date(T + min * MIN).toISOString(), payload });
    const events = [
      ev(0, 'game_status', { status: 'running' }),
      ev(0, 'br_started', { seed: 5 }),
      ev(10, 'game_status', { status: 'paused' }),
      ev(15, 'game_status', { status: 'running' }),
      ev(16, 'br_eliminated', { membershipId: 'b' }),
      ev(20, 'br_victory', { teamId: 't1', reason: 'last' }),
    ];
    const base = { rules, defaultCenter: center, grid: null };
    expect(brAt(base, events, T + 12 * MIN)?.playedMs).toBe(10 * MIN);
    expect(brAt(base, events, T + 17 * MIN)?.playedMs).toBe(12 * MIN);
    expect(brAt(base, events, T + 17 * MIN)?.eliminated).toEqual(['b']);
    const end = brAt(base, events, T + 30 * MIN)!;
    expect(end.playedMs).toBe(15 * MIN);
    expect(end.victory?.teamId).toBe('t1');
    expect(brAt(base, events, T - MIN)).toBeNull();
  });
});
