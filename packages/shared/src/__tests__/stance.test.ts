import { describe, expect, it } from 'vitest';
import { distanceMeters } from '../geo.js';
import { assignSlots, FORMATIONS, followLeader, ghostShown, newTrack, placeFrom, stanceLayout, stanceUnits, turn, type StanceTrack } from '../stance.js';

const O: [number, number] = [2.35, 48.85];
const shapes = [['sector', null] as const, ...FORMATIONS.map((f) => ['formation', f] as const)];

describe('dispositif du groupe (D121)', () => {
  it('chaque homme a sa place, à l\'écartement voulu, et aucun secteur ne couvre un équipier', () => {
    for (const [kind, shape] of shapes) {
      for (let n = 1; n <= 12; n++) {
        const { slots, leader } = stanceLayout(kind, shape, n, 10);
        expect(slots, `${shape} ${n}`).toHaveLength(n);
        const all = [...slots, { x: 0, y: 0, ...(leader ?? { facing: 0, arc: 0 }) }];
        all.forEach((a, i) =>
          all.forEach((b, j) => {
            if (i === j) return;
            expect(Math.hypot(a.x - b.x, a.y - b.y), `écart ${shape} ${n}`).toBeGreaterThan(5);
            if (!a.arc) return;
            const to = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI;
            expect(Math.abs(turn(a.facing, to)), `tir ${shape} ${n} : ${i} vers ${j}`).toBeGreaterThanOrEqual(a.arc / 2 - 0.01);
          }),
        );
      }
    }
  });

  it('les secteurs couvrent les 360°', () => {
    for (let n = 1; n <= 10; n++) {
      const { slots, leader } = stanceLayout('sector', null, n, 10);
      const arcs = [...slots, ...(leader ? [leader] : [])];
      for (let a = 0; a < 360; a += 5) expect(arcs.some((s) => Math.abs(turn(s.facing, a)) <= s.arc / 2 + 0.01), `${n} hommes, ${a}°`).toBe(true);
    }
  });

  it('place selon les rôles : éclaireur en tête de colonne, radio derrière le chef, mitrailleuse à l\'aile', () => {
    const men = [['r1', 'rifleman'], ['radio', 'radio'], ['mg', 'mg'], ['recon', 'recon'], ['r2', 'rifleman']].map(([id, role]) => ({ id: id!, role: role!, position: null }));
    const who = (shape: 'column' | 'line') => {
      const { slots } = stanceLayout('formation', shape, men.length, 10);
      const ids = assignSlots(slots, men, (s) => placeFrom(O, 0, s.x, s.y));
      return new Map(ids.map((id, i) => [id, slots[i]!]));
    };
    const column = who('column');
    expect(column.get('recon')!.y).toBe(10);
    expect(column.get('radio')!.y).toBe(-10);
    expect(column.get('mg')!.y).toBe(-20);
    expect(Math.abs(who('line').get('mg')!.x)).toBeGreaterThanOrEqual(20);
  });

  it('x à droite, y devant : face à l\'est, la droite est au sud', () => {
    const [lon, lat] = placeFrom(O, 90, 10, 0);
    expect(lon).toBeCloseTo(O[0], 6);
    expect(lat).toBeLessThan(O[1]);
    expect(distanceMeters({ lon: O[0], lat: O[1] }, { lon, lat })).toBeCloseTo(10, 0);
  });

  /** Marche du chef : `[cap, mètres]…` par pas de 4 m toutes les 3 s. */
  const walk = (t: StanceTrack, from: [number, number], legs: Array<[number, number]>) => {
    let pos = from;
    const axes: number[] = [];
    for (const [course, dist] of legs) {
      for (let d = 0; d < dist; d += 4) {
        pos = placeFrom(pos, course, 0, 4);
        t = followLeader(t, pos, 5, t.at + 3000);
        axes.push(t.axis);
      }
    }
    return { t, pos, axes };
  };

  it('un pas de côté à 90° ne fait pas tourner le dispositif', () => {
    const { t } = walk(newTrack(0, O, 0), O, [[0, 40], [90, 12], [0, 40]]);
    expect(Math.abs(turn(0, t.axis))).toBeLessThan(5);
  });

  it('une vraie nouvelle direction engage une rotation progressive', () => {
    const { t, axes } = walk(newTrack(0, O, 0), O, [[0, 40], [90, 80]]);
    expect(Math.abs(turn(90, t.axis))).toBeLessThan(5);
    axes.forEach((a, i) => i && expect(Math.abs(turn(axes[i - 1]!, a))).toBeLessThanOrEqual(15.01));
  });

  it('suit une route qui s\'incurve doucement, et le chef de près', () => {
    const { t, pos } = walk(newTrack(0, O, 0), O, [[10, 40], [20, 40], [30, 40], [40, 60]]);
    expect(Math.abs(turn(40, t.axis))).toBeLessThan(12);
    expect(distanceMeters({ lon: t.anchor[0], lat: t.anchor[1] }, { lon: pos[0], lat: pos[1] })).toBeLessThan(5);
  });

  it('un relevé imprécis est ignoré', () => {
    const t = newTrack(0, O, 0);
    expect(followLeader(t, placeFrom(O, 90, 0, 60), 80, 3000)).toBe(t);
  });

  it('le fantôme s\'efface en place et ne clignote pas autour du seuil', () => {
    expect(ghostShown(true, 4, 10)).toBe(false);
    expect(ghostShown(false, 7, 10)).toBe(false);
    expect(ghostShown(true, 7, 10)).toBe(true);
    expect(ghostShown(false, 12, 10)).toBe(true);
  });

  it('le groupe comprend ses équipes de feu ; une section, seulement son noyau', () => {
    const units = [
      { id: 's', parentId: null, kind: 'section' },
      { id: 'g', parentId: 's', kind: 'squad' },
      { id: 'e', parentId: 'g', kind: 'team' },
    ];
    expect(stanceUnits(units, 'g')).toEqual(['g', 'e']);
    expect(stanceUnits(units, 's')).toEqual(['s']);
  });
});
