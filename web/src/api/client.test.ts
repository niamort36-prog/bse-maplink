import { describe, expect, it } from 'vitest';
import { ApiRequestError, isTransient } from './client';

describe('envois en attente (D130)', () => {
  it('une panne passagère garde l\'action, un refus du serveur l\'abandonne', () => {
    const is = (status: number, code: 'NETWORK' | 'INTERNAL' = 'INTERNAL') => isTransient(new ApiRequestError(status, code, ''));
    expect([is(0, 'NETWORK'), is(429), is(502), is(503), is(504)]).toEqual([true, true, true, true, true]);
    expect([is(400), is(403), is(409), is(500), isTransient(new Error())]).toEqual([false, false, false, false, false]);
  });
});
