import { describe, expect, it } from 'vitest';
import type { Flag, Team } from '@bse/shared';
import { captureOrder } from './FlagConditions';

const team = (id: string, name: string) => ({ id, name }) as Team;
const flag = (id: string, name: string, prerequisites: Flag['prerequisites']) => ({ id, name, prerequisites }) as Flag;

describe('ordre de capture par camp (D92, D119)', () => {
  const teams = [team('b', 'Bleus'), team('r', 'Rouges')];
  const nord = flag('n', 'Nord', { flagIds: [], mode: 'all', byTeam: {} });
  const sud = flag('s', 'Sud', { flagIds: [], mode: 'all', byTeam: {} });

  it('même logique pour tous : la liste des drapeaux', () => {
    const qg = flag('q', 'QG Rouge', { flagIds: ['n', 's'], mode: 'all', byTeam: {} });
    expect(captureOrder(qg, [nord, sud, qg], teams)).toEqual([{ team: null, names: ['Nord', 'Sud'], any: false }]);
  });

  it('une logique par camp : chaque équipe dans l\'ordre des équipes, liste vide sans condition', () => {
    const qg = flag('q', 'QG Rouge', { flagIds: [], mode: 'all', byTeam: { r: { flagIds: [], mode: 'all' }, b: { flagIds: ['n', 's'], mode: 'any' } } });
    expect(captureOrder(qg, [nord, sud, qg], teams)).toEqual([
      { team: teams[0], names: ['Nord', 'Sud'], any: true },
      { team: teams[1], names: [], any: false },
    ]);
  });
});
