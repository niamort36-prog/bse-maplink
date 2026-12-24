import { describe, expect, it, vi } from 'vitest';
import type { PlayerProfile } from '@bse/shared';

const { store } = vi.hoisted(() => {
  const store = new Map<string, Response>();
  const cache = { put: async (k: string, r: Response) => void store.set(k, r), match: async (k: string) => store.get(k)?.clone(), delete: async (k: string) => store.delete(k) };
  (globalThis as { caches?: unknown }).caches = { open: async () => cache };
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  return { store };
});
const { exportPast, importPast, savedReplay } = await import('./saved');
const { remaining } = await import('./remaining');

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const profile = (n: number) =>
  ({
    membershipId: id(n), playerId: id(n), nickname: 'Falcon', callsign: 'F1', individualRole: 'rifleman', level: 5, rankLabel: 'Soldat',
    game: { id: id(n), name: `Partie ${n}`, status: 'ended', bounds: null, defaultBasemap: 'ign-plan', quick: false, sandbox: false, parentId: null, expiresAt: null },
    team: { id: id(9), name: 'Bleus' }, unit: null,
  }) as PlayerProfile;

describe('parties terminées (D128)', () => {
  it('temps restant : jours, heures, minutes, puis rien', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(remaining('2026-01-03T05:30:00Z', now)).toEqual({ unit: 'd', a: 2, b: 5 });
    expect(remaining('2026-01-01T05:30:00Z', now)).toEqual({ unit: 'h', a: 5, b: 30 });
    expect(remaining('2026-01-01T00:01:05Z', now)).toEqual({ unit: 'm', a: 1, b: 5 });
    expect(remaining('2026-01-01T00:00:00Z', now)).toBeNull();
  });

  it('export puis lecture sur un autre appareil : fiches et replays gardés, jamais le jeton', async () => {
    const replay = { format: 'bse-replay', version: 1, exportedAt: '', meta: { game: { id: id(1) } }, tracks: {} };
    store.set(`https://replay.invalid/${id(1)}`, new Response(JSON.stringify(replay)));
    const text = await (await exportPast([
      { token: 'secret', profile: profile(1), endedAt: '2026-01-01T00:00:00Z', purgeAt: null, saved: true },
      { token: 'secret', profile: profile(2), endedAt: null, purgeAt: null },
    ])).text();
    expect(text).not.toContain('secret');
    store.clear();
    const list = await importPast(text);
    expect(list.map((g) => [g.profile.game.name, g.token, !!g.saved, g.endedAt])).toEqual([['Partie 1', null, true, '2026-01-01T00:00:00Z'], ['Partie 2', null, false, null]]);
    expect(await savedReplay(id(1))).toEqual(replay);
    expect(await savedReplay(id(2))).toBeNull();
    await expect(importPast('{"format":"autre"}')).rejects.toThrow();
  });
});
