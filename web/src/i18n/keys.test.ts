import { describe, expect, it } from 'vitest';
import fr from './fr.json';
import en from './en.json';

const keys = (o: object, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

describe('traductions', () => {
  it('l\'anglais couvre exactement les clés françaises', () => {
    expect(keys(en).sort()).toEqual(keys(fr).sort());
  });
});
