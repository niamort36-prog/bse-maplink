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
const { usePlayerSession } = await import('./playerSession');

const profile = (id: string, sandbox: boolean) => ({ membershipId: `m-${id}`, game: { id, sandbox } }) as unknown as PlayerProfile;
const at = () => usePlayerSession.getState();

describe('partie et sandbox côte à côte (D125)', () => {
  beforeEach(() => {
    for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
    usePlayerSession.setState({ token: null, profile: null, other: null, endedReason: null });
  });

  it('ouvrir un sandbox garde la partie ; le quitter y ramène, avec ses caches', () => {
    at().join('t1', profile('partie', false));
    at().show(true); // pas encore de sandbox : la partie reste active
    expect(at().token).toBe('t1');
    at().join('t2', profile('plan', true));
    expect([at().token, at().other?.token]).toEqual(['t2', 't1']);
    localStorage.setItem('bse.objects.player.partie', '[]');
    localStorage.setItem('bse.objects.player.plan', '[]');
    localStorage.setItem('bse.backlog', 'trace');
    at().leave('revoked');
    expect([at().token, at().other, at().endedReason]).toEqual(['t1', null, null]);
    expect(localStorage.getItem('bse.objects.player.partie')).toBe('[]');
    expect(localStorage.getItem('bse.backlog')).toBe('trace');
    expect(localStorage.getItem('bse.objects.player.plan')).toBeNull();
  });

  it('on passe de l\'un à l\'autre ; sans partie, la carte libre reste accessible', () => {
    at().join('t2', profile('plan', true));
    at().show(false);
    expect([at().token, at().other?.token]).toEqual([null, 't2']);
    at().show(false);
    expect(at().token).toBeNull();
    at().show(true);
    expect([at().token, at().other]).toEqual(['t2', null]);
    // Rejoindre une partie depuis le sandbox le garde ; quitter la partie ne rouvre pas le sandbox.
    at().join('t3', profile('partie', false));
    expect(at().other?.token).toBe('t2');
    at().leave();
    expect([at().token, at().other?.token]).toEqual([null, 't2']);
  });

  it('quitter la partie ferme aussi le sandbox ouvert depuis elle (D126)', () => {
    at().join('t1', profile('partie', false));
    const box = profile('plan', true);
    at().join('t2', { ...box, game: { ...box.game, parentId: 'partie' } });
    at().show(false);
    localStorage.setItem('bse.objects.player.plan', '[]');
    at().leave();
    expect([at().token, at().other]).toEqual([null, null]);
    expect(localStorage.getItem('bse.objects.player.plan')).toBeNull();
  });

  it('une seconde partie remplace la première', () => {
    at().join('t1', profile('a', false));
    at().join('t2', profile('b', false));
    expect([at().token, at().other]).toEqual(['t2', null]);
  });
});
