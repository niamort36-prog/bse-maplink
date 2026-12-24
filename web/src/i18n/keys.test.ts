import { describe, expect, it } from 'vitest';
import fr from './fr.json';
import en from './en.json';
import { unbreakable } from './index';

const keys = (o: object, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

describe('traductions', () => {
  it('l\'anglais couvre exactement les clés françaises', () => {
    expect(keys(en).sort()).toEqual(keys(fr).sort());
  });

  it('ponctuation et unités restent collées à leur mot', () => {
    expect(unbreakable({ a: { b: 'Statut « touché » : gardé {{n}} h, 72 h. 3 hommes ?' } })).toEqual({
      a: { b: 'Statut «\u00a0touché\u00a0»\u00a0: gardé {{n}}\u00a0h, 72\u00a0h. 3 hommes\u00a0?' },
    });
  });
});
