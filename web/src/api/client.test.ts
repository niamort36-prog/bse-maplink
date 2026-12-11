import { describe, expect, it } from 'vitest';
import { tokenFromText } from './client';

describe('lecture des liens d\'invitation', () => {
  it('extrait le jeton d\'une URL complète, même sous un sous-chemin', () => {
    expect(tokenFromText('https://exemple.github.io/bse-maplink/join/abc-_1.XyZ_9')).toBe('abc-_1.XyZ_9');
  });
  it('accepte le jeton seul', () => {
    expect(tokenFromText('  abc.def ')).toBe('abc.def');
  });
  it('ignore un texte quelconque', () => {
    expect(tokenFromText('https://exemple.fr/autre')).toBeNull();
  });
});
