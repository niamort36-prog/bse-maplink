import { describe, expect, it } from 'vitest';
import { changesPlan, isCommand, keepStanding, type Standing } from '../standing';

describe('ordres reçus', () => {
  it('reconnaît un ordre, pas une question ni un renseignement', () => {
    for (const t of ['Vautour, envoyez Bravo au moulin', 'QG, il faut tenir le pont', 'Vautour, attaque le fort', 'TOC, ne laissez personne passer', 'Vautour, dites à tout le monde : silence radio', 'Vautour, faites avancer Charlie']) expect(isCommand(t), t).toBe(true);
    for (const t of ['Vautour, vous me recevez ?', 'Vautour, vous avez du monde au nord', 'Vautour, attaque ennemie au nord', 'Vautour, on est en place chez Alpha', 'Vautour, envoyez-vous Bravo ?', 'Vautour, comme vous dites, on tient']) expect(isCommand(t), t).toBe(false);
  });
  it('seul un ordre de manœuvre refait le plan', () => {
    expect(changesPlan('Vautour, défendez le pont')).toBe(true);
    expect(changesPlan('Vautour, parlez moins')).toBe(false);
  });
  it('garde les derniers, deux heures au plus', () => {
    const at = (n: number): Standing => ({ id: String(n), at: n, by: 'x', rank: 'orga', text: 't', position: null });
    expect(keepStanding([1, 2, 3, 4, 5, 6].map(at), at(7), 8).map((x) => x.id)).toEqual(['2', '3', '4', '5', '6', '7']);
    expect(keepStanding([at(0)], null, 3 * 3_600_000)).toEqual([]);
  });
});
