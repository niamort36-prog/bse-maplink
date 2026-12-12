import { describe, expect, it } from 'vitest';
import type { Zone } from '@bse/shared';
import { escortArrows, zoneAnchor } from './model';

const zone = (id: string, lon: number): Zone =>
  ({
    id,
    gameId: 'g',
    name: id,
    shape: 'polygon',
    type: 'objective',
    geometry: { type: 'Polygon', coordinates: [[[lon, 48.85], [lon + 0.001, 48.85], [lon + 0.001, 48.851], [lon, 48.851], [lon, 48.85]]] },
    style: { radius: null },
  }) as unknown as Zone;

describe('chemin de l\'escorte (D77)', () => {
  const zones = [zone('a', 2.35), zone('b', 2.36), zone('c', 2.37)];
  const steps = (done: Array<boolean | null>) => ['a', 'b', 'c'].map((zoneId, i) => ({ zoneId, holdMs: 0, alertEnemies: true, done: done[i]!, progressMs: null }));

  it("une flèche d'une étape à la suivante, raccourcie au bord des zones, grise une fois faite", () => {
    const arrows = escortArrows({ ordered: true, steps: steps([true, true, false]) }, zones);
    expect(arrows.map((x) => [x.from, x.to, x.done])).toEqual([['a', 'b', true], ['b', 'c', false]]);
    const center = zoneAnchor(zones[0]!)!.center;
    expect(arrows[0]!.line[0][0]).toBeGreaterThan(center[0]);
  });

  it("rien si l'ordre est libre, ni vers une zone que l'on ne voit pas", () => {
    expect(escortArrows({ ordered: false, steps: steps([false, false, false]) }, zones)).toEqual([]);
    expect(escortArrows({ ordered: true, steps: steps([false, false, false]) }, [zones[0]!, zones[2]!])).toEqual([]);
  });
});
