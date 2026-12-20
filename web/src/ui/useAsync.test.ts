import { describe, expect, it } from 'vitest';
import { retryDelay } from './useAsync';

describe('nouvel essai après une coupure (D109)', () => {
  it('s’espace de plus en plus, sans dépasser 30 s', () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelay)).toEqual([2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });
});
