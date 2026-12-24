import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerProfile } from '@bse/shared';

vi.hoisted(() => {
  const map = new Map<string, string>();
  const ls = new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => (k === 'getItem' ? (x: string) => map.get(x) ?? null : k === 'setItem' ? (x: string, v: string) => void map.set(x, v) : k === 'removeItem' ? (x: string) => void map.delete(x) : undefined),
    ownKeys: () => [...map.keys()],
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  });
  (globalThis as { localStorage?: unknown }).localStorage = ls;
});
const { usePlayerSession, waitingSlot, overflow, migrate } = await import('./playerSession');

const profile = (id: string, sandbox: boolean, game: object = {}) => ({ membershipId: `m-${id}`, game: { id, sandbox, status: 'running', expiresAt: null, ...game } }) as unknown as PlayerProfile;
const at = () => usePlayerSession.getState();
const state = () => [at().token, ...at().others.map((o) => o.token)];
const past = () => at().past.map((g) => [g.profile.game.id, g.token]);

describe('parties et sandbox côte à côte (D125, D128)', () => {
  beforeEach(() => {
    for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
    usePlayerSession.setState({ token: null, profile: null, others: [], past: [], endedReason: null });
  });

  it('ouvrir un sandbox garde la partie ; le quitter y ramène, avec ses caches', () => {
    at().join('t1', profile('partie', false));
    at().join('t2', profile('plan', true));
    expect(state()).toEqual(['t2', 't1']);
    localStorage.setItem('bse.objects.player.partie', '[]');
    localStorage.setItem('bse.objects.player.plan', '[]');
    localStorage.setItem('bse.backlog', 'trace');
    at().leave('revoked');
    expect([...state(), at().endedReason]).toEqual(['t1', null]);
    expect(localStorage.getItem('bse.objects.player.partie')).toBe('[]');
    expect(localStorage.getItem('bse.backlog')).toBe('trace');
    expect(localStorage.getItem('bse.objects.player.plan')).toBeNull();
    expect(past()).toEqual([]);
  });

  it('on passe de l\'un à l\'autre ; sans partie, la carte libre reste accessible', () => {
    at().join('t2', profile('plan', true));
    at().open(null);
    expect(state()).toEqual([null, 't2']);
    at().open('inconnu');
    expect(state()).toEqual([null, 't2']);
    at().open('plan');
    expect(state()).toEqual(['t2']);
    // Quitter la partie ne rouvre pas le sandbox.
    at().join('t3', profile('partie', false));
    at().leave();
    expect(state()).toEqual([null, 't2']);
  });

  it('quitter la partie ferme aussi le sandbox ouvert depuis elle (D126)', () => {
    at().join('t1', profile('partie', false));
    at().join('t2', profile('plan', true, { parentId: 'partie' }));
    expect(waitingSlot(at())?.token).toBe('t1');
    at().open('partie');
    localStorage.setItem('bse.objects.player.plan', '[]');
    at().leave();
    expect(state()).toEqual([null]);
    expect(localStorage.getItem('bse.objects.player.plan')).toBeNull();
  });

  it('deux parties et deux sandbox ; la troisième ferme la moins récemment utilisée, gardée pour son replay', () => {
    at().join('a', profile('A', false));
    at().join('x', profile('X', true));
    at().join('b', profile('B', false));
    at().join('y', profile('Y', true));
    expect(state()).toEqual(['y', 'b', 'x', 'a']);
    at().open('A');
    localStorage.setItem('bse.chat.player.A', '[]');
    localStorage.setItem('bse.chat.player.B', '[]');
    expect(overflow(at(), false).map((s) => s.token)).toEqual(['b']);
    expect(at().join('c', profile('C', false)).map((s) => s.token)).toEqual(['b']);
    expect(state()).toEqual(['c', 'a', 'y', 'x']);
    expect(past()).toEqual([['B', 'b']]);
    expect([localStorage.getItem('bse.chat.player.A'), localStorage.getItem('bse.chat.player.B')]).toEqual(['[]', null]);
    // Un sandbox fermé ne laisse rien ; revenir dans une partie quittée la sort de la liste.
    expect(at().join('z', profile('Z', true)).map((s) => s.token)).toEqual(['x']);
    expect(past()).toEqual([['B', 'b']]);
    at().join('b2', profile('B', false));
    expect(past()).toEqual([['A', 'a']]);
  });

  it('rejoindre à nouveau la même partie n\'en ferme aucune autre', () => {
    at().join('a', profile('A', false));
    at().join('b', profile('B', false));
    expect(at().join('a2', profile('A', false))).toEqual([]);
    expect(state()).toEqual(['a2', 'b']);
  });

  it('partie finie puis effacée du serveur : ma fiche reste ; retiré en cours de partie : rien', () => {
    at().join('a', profile('A', false, { status: 'ended' }));
    at().leave('revoked');
    expect(past()).toEqual([['A', null]]);
    at().join('b', profile('B', false));
    at().leave('revoked');
    expect([past(), at().endedReason]).toEqual([[['A', null]], 'revoked']);
    at().join('c', profile('C', false));
    at().open(null);
    at().close('C', { token: null });
    expect(past()).toEqual([['A', null]]);
  });

  it('reprend la session gardée par une version d\'avant', () => {
    const other = { token: 't1', profile: profile('partie', false) };
    expect(migrate({ token: 't2', profile: profile('plan', true), other })).toMatchObject({ token: 't2', others: [other], past: [] });
    expect(migrate({ token: null, profile: null, other: null })).toMatchObject({ token: null, others: [] });
  });
});
