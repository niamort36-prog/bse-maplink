import { describe, expect, it } from 'vitest';
import { BLUFOR_COLOR, type Flag } from '@bse/shared';
import { capturableBy, flagArrows, flagColor, NEUTRAL_FLAG_COLOR } from './model';

const A = 'team-a';
const B = 'team-b';
const flag = (id: string, owner: string | null, prereq: string[] = [], position: [number, number] = [2, 47], byTeam: Flag['prerequisites']['byTeam'] = {}): Flag => ({
  id,
  gameId: 'g',
  name: id,
  position,
  ownerTeamId: owner,
  orgaLocked: false,
  prerequisites: { flagIds: prereq, mode: 'all', byTeam },
  tagId: null,
  hasQr: true,
  value: 1,
  capturedAt: null,
  updatedAt: '',
});

describe('drapeaux sur la carte (D71)', () => {
  it('gris neutre, BLUFOR à soi, REDFOR adverse, ou couleur imposée', () => {
    expect(flagColor(null, { teamId: A })).toBe(NEUTRAL_FLAG_COLOR);
    expect(flagColor(A, { teamId: A })).toBe(BLUFOR_COLOR);
    expect(flagColor(B, { teamId: A })).not.toBe(BLUFOR_COLOR);
    expect(flagColor(B, { teamId: null, colors: new Map([[B, '#123456']]) })).toBe('#123456');
  });

  it('flèche du drapeau requis vers celui qu\'il ouvre, « ouverte » pour l\'équipe qui le tient', () => {
    const f1 = flag('f1', A, [], [2, 47]);
    const f2 = flag('f2', B, ['f1'], [2.01, 47]);
    const f3 = flag('f3', null, ['f2'], [2.02, 47]);
    const flags = [f1, f2, f3];
    const arrows = flagArrows(flags, { teamId: A });
    expect(arrows.map((a) => [a.from, a.to, a.open])).toEqual([['f1', 'f2', true], ['f2', 'f3', false]]);
    expect(arrows[0]!.color).toBe(BLUFOR_COLOR);
    expect(capturableBy(f3, A, flags)).toBe(false);
    expect(capturableBy(f3, B, flags)).toBe(true);
    expect(capturableBy({ ...f2, orgaLocked: true }, A, flags)).toBe(false);
  });

  it('conditions propres à chaque camp : le joueur ne voit que son chemin, la console les deux (D75)', () => {
    // Bleu (A) prend 1 et 2 avant 3 ; Rouge (B) prend 4 et 5 avant 3.
    const f1 = flag('f1', A, [], [2, 47]);
    const f2 = flag('f2', A, [], [2, 47.01]);
    const f4 = flag('f4', B, [], [2.04, 47]);
    const f5 = flag('f5', null, [], [2.04, 47.01]);
    const f3 = flag('f3', null, [], [2.02, 47.005], { [A]: { flagIds: ['f1', 'f2'], mode: 'all' }, [B]: { flagIds: ['f4', 'f5'], mode: 'all' } });
    const flags = [f1, f2, f4, f5, f3];
    expect(flagArrows(flags, { teamId: A }).map((a) => a.from)).toEqual(['f1', 'f2']);
    expect(flagArrows(flags, { teamId: B }).map((a) => a.from)).toEqual(['f4', 'f5']);
    expect(capturableBy(f3, A, flags)).toBe(true);
    expect(capturableBy(f3, B, flags)).toBe(false);
    const colors = new Map([[A, '#0000ff'], [B, '#ff0000']]);
    const all = flagArrows(flags, { teamId: null, colors });
    expect(all.map((a) => [a.from, a.color])).toEqual([['f1', '#0000ff'], ['f2', '#0000ff'], ['f4', '#ff0000'], ['f5', '#ff0000']]);
  });
});
