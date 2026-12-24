import { describe, expect, it } from 'vitest';
import { moveItem } from './mode-ui';

describe('ordre des zones d\'un mode de jeu (D119)', () => {
  it('déplace un élément vers le bas ou vers le haut sans toucher aux autres', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });
});
