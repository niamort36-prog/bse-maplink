import { describe, expect, it } from 'vitest';
import { employment, extraOf, squadText, strength } from '../forces';
import { readCount } from '../squads';
import { state, uuid } from './helpers';

describe('rapport de squad', () => {
  it.each([
    ['8 en tout, 1 medic, 1 mitrailleur, munitions pleines', true, 8],
    ['on est 8', false, 8],
    ['Nous sommes huit dont un medic', false, 8],
    ['on est 7 plus moi', true, 8],
    ['on est 7 + moi', true, 8],
    ['effectif 6, tout va bien', false, 6],
    ['on n\'est plus que 5', false, 5],
    ['8', true, 8],
    ['oui 8 joueurs', true, 8],
    ['je suis seul', true, 1],
    ['1 medic, 1 mitrailleur, munitions pleines', true, null],
    ['8', false, null],
    ['8 hommes au nord', false, null],
    ['je vois 8 hommes', true, null],
    ['on est 3 contre 10', false, null],
    ['on est 2 blessés', false, null],
    ['on est 10 minutes en retard', false, null],
    ['on est à 200 m du Moulin', true, null],
  ] as const)('« %s » (demandé : %s) → %s', (text, asked, n) => expect(readCount(text, asked)).toBe(n));

  it('un seul téléphone pour huit : l\'effectif réel compte partout', () => {
    const s = state();
    const id = uuid(50);
    const one = { ...s, live: { ...s.live!, members: s.live!.members.filter((m) => m.membershipId === s.profile.membershipId || m.nickname === 'Joueur1') } };
    expect(employment(one).join()).toContain('1 homme en jeu seulement');
    const told = { ...one, squads: { [id]: { askedAt: 0, asks: 1, count: 8, by: 'Joueur1', text: '8 en tout, 1 medic' } } };
    expect(extraOf(told, id)).toBe(7);
    expect(employment(told).join()).not.toContain('homme en jeu seulement');
    expect(strength(told)).toMatch(/8 hommes en jeu sur 8, dont 7 sans l'application\. .*Alpha \(8\)/);
    expect(squadText(told, id)).toContain('8, dont 7 sans l\'application');
    // Annoncé moins que l'application n'en montre : rien à ajouter.
    expect(extraOf({ ...s, squads: { [id]: { askedAt: 0, asks: 1, count: 1 } } }, id)).toBe(0);
  });
});
