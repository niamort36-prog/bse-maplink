import { describe, expect, it } from 'vitest';
import { remapIds } from '../index.js';

describe('terrains (D96)', () => {
  it('réécrit les identifiants connus partout, clés d\'objet comprises, sans toucher au reste', () => {
    const ids = new Map([['A', 'a'], ['Z', 'z']]);
    const out = remapIds({ attackerTeamId: 'A', sectors: [{ zoneId: 'Z', line: 1 }], byTeam: { A: { flagIds: ['Z'] } }, label: 'Ab', n: 3, none: null }, ids);
    expect(out).toEqual({ attackerTeamId: 'a', sectors: [{ zoneId: 'z', line: 1 }], byTeam: { a: { flagIds: ['z'] } }, label: 'Ab', n: 3, none: null });
  });
});
