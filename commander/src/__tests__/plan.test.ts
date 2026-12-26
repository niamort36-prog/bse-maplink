import { destination } from '@web/objects/geometry';
import { describe, expect, it } from 'vitest';
import { ASKS_PLAN, planText, progress, withoutBearings, withoutRefs, type MissionPlan } from '../plan';
import { plain } from '../emergency';
import { Grid } from '../terrain/grid';
import { findSectors } from '../terrain/sectors';
import { CENTER, NOW, state, uuid } from './helpers';
import { data } from './land';

const MIN = 60_000;
const plan = (far: number): MissionPlan => ({
  objective: 'Tenir le hameau.', madeAt: NOW, step: 0,
  steps: [{ goal: 'Prendre la lisière.', holdMs: 2 * MIN, startedAt: NOW, orders: [uuid(1)], doneAt: null, tasks: [{ unitId: uuid(50), unitName: 'Alpha', text: 'Tenez la lisière.', at: destination(CENTER, 0, far), where: null, arrivedAt: null }] }],
});
const order = (n: number) => ({ id: uuid(n), kind: 'order' as const, unitId: uuid(50), body: 'x', senderName: 'x', senderMembershipId: uuid(9), createdAt: new Date(NOW + MIN).toISOString(), recipients: [] });

describe('plan de mission', () => {
  it('attend l\'arrivée, tient la position, puis passe à la suite', () => {
    const p = plan(30);
    expect(progress(p, state(), NOW)).toBe('going');
    expect(p.steps[0]!.tasks[0]!.arrivedAt).toBe(NOW);
    expect(planText(p)).toContain('[sur place]');
    expect(progress(p, state(), NOW + MIN)).toBe('going');
    expect(progress(p, state(), NOW + 2 * MIN)).toBe('done');
    expect(progress({ ...p, step: 1 }, state(), NOW)).toBe('finished');
  });

  it('voit le retard, l\'ordre venu d\'ailleurs et l\'unité vide', () => {
    expect(progress(plan(400), state(), NOW + 10 * MIN)).toBe('going');
    expect(progress(plan(400), state(), NOW + 25 * MIN)).toBe('late');
    expect(progress(plan(400), state({ orders: [order(1)] } as never), NOW + 2 * MIN)).toBe('going');
    expect(progress(plan(400), state({ orders: [order(2)] } as never), NOW + 2 * MIN)).toBe('diverted');
    const s = state();
    expect(progress(plan(400), { ...s, live: { ...s.live!, members: s.live!.members.map((m) => ({ ...m, status: 'out' as const })) } }, NOW)).toBe('gone');
  });

  it('ôte les directions écrites par l\'IA, sans abîmer la phrase', () => {
    expect(withoutBearings('Occuper la lisière au sud-ouest du Puy de las Fons pour couvrir Bravo.')).toBe('Occuper la lisière pour couvrir Bravo.');
    expect(withoutBearings('Fixer l\'ennemi au nord et tenir la route.')).toBe('Fixer l\'ennemi et tenir la route.');
    expect(withoutBearings('Tenez à l\'est de la Farge.')).toBe('Tenez.');
    expect(withoutBearings('Avancez vers le secteur nord-est, le flanc est exposé.')).toBe('Avancez vers le secteur, le flanc est exposé.');
    expect(withoutBearings('Il est armé, restez au contact.')).toBe('Il est armé, restez au contact.');
  });

  it('ôte les références internes', () => {
    expect(withoutRefs('Prendre le Moulin (F2) et tenir le Pont (F1, K3).')).toBe('Prendre le Moulin et tenir le Pont.');
  });

  it('distingue une demande de plan d\'une question', () => {
    expect(ASKS_PLAN.test(plain('Vautour, refais le plan'))).toBe(true);
    expect(ASKS_PLAN.test(plain('Vautour, prépare-nous un nouveau plan'))).toBe(true);
    expect(ASKS_PLAN.test(plain('Vautour, quel est le plan ?'))).toBe(false);
  });
});

describe('secteurs de la zone', () => {
  it('couvre la zone permise, sur des points praticables, et rien dehors', () => {
    const grid = new Grid(data());
    const mask = new Uint8Array(grid.width * grid.height);
    const half = Math.floor(grid.width / 2);
    for (let i = 0; i < mask.length; i++) mask[i] = i % grid.width < half ? 1 : 0;
    const sectors = findSectors(grid, mask, 25, () => null);
    expect(sectors.length).toBeGreaterThan(3);
    for (const s of sectors) {
      const i = grid.index(s.at)!;
      expect(mask[i]).toBe(1);
      expect(grid.standable(i, 25)).toBe(true);
    }
    expect(findSectors(grid, new Uint8Array(mask.length), 25, () => null)).toEqual([]);
  });
});
