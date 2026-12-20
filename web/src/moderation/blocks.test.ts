import { describe, expect, it, vi } from 'vitest';
import { blockedIn, setBlocked } from './blocks';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

describe('joueurs bloqués (D108)', () => {
  it('rend toujours le même instantané tant que rien ne change (sinon boucle infinie de React)', () => {
    expect(blockedIn(null)).toBe(blockedIn(null));
    expect(blockedIn('partie-a')).toBe(blockedIn('partie-a'));
  });
  it('bloque puis débloque', () => {
    setBlocked('partie-b', 'm1', true);
    expect(blockedIn('partie-b')).toEqual(['m1']);
    setBlocked('partie-b', 'm1', false);
    expect(blockedIn('partie-b')).toEqual([]);
  });
});
