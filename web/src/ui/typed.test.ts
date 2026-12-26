import { expect, it } from 'vitest';
import { isDraft } from './typed';

it('seul un texte écrit et pas encore envoyé retient la fenêtre', () => {
  expect(isDraft({ type: 'text', value: 'RAS' }, true)).toBe(true);
  expect(isDraft({ type: 'textarea', value: 'RAS' }, true)).toBe(true);
  // Champ déjà rempli mais pas touché, message envoyé (champ vidé), recherche, curseur.
  expect(isDraft({ type: 'text', value: 'Alpha' }, false)).toBe(false);
  expect(isDraft({ type: 'text', value: ' ' }, true)).toBe(false);
  expect(isDraft({ type: 'search', value: 'char' }, true)).toBe(false);
  expect(isDraft({ type: 'range', value: '3' }, true)).toBe(false);
});
