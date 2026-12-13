import { describe, expect, it } from 'vitest';
import type { Flag, Team } from '@bse/shared';
import { conditionsSummary } from './FlagConditions';

const team = (id: string, name: string) => ({ id, name }) as Team;
const flag = (id: string, name: string, prerequisites: Flag['prerequisites']) => ({ id, name, prerequisites }) as Flag;

describe('résumé des conditions de capture (D92)', () => {
  const teams = [team('b', 'Bleus'), team('r', 'Rouges')];
  const nord = flag('n', 'Nord', { flagIds: [], mode: 'all', byTeam: {} });
  const sud = flag('s', 'Sud', { flagIds: [], mode: 'all', byTeam: {} });

  it('même logique pour tous : la liste des drapeaux', () => {
    const qg = flag('q', 'QG Rouge', { flagIds: ['n', 's'], mode: 'all', byTeam: {} });
    expect(conditionsSummary(qg, [nord, sud, qg], teams)).toBe('Nord, Sud');
  });

  it('une logique par camp : chaque équipe dans l\'ordre des équipes, « libre » sans condition', () => {
    const qg = flag('q', 'QG Rouge', { flagIds: [], mode: 'all', byTeam: { r: { flagIds: [], mode: 'all' }, b: { flagIds: ['n', 's'], mode: 'all' } } });
    expect(conditionsSummary(qg, [nord, sud, qg], teams, 'libre')).toBe('Bleus : Nord, Sud · Rouges : libre');
  });
});
