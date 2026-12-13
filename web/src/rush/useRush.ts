import { useCallback, useEffect, useState } from 'react';
import type { RushState } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

/** Gardé hors ligne sous `bse.rush.*`, effacé en quittant la partie. */
const cacheKey = (as: Identity, gameId: string) => `bse.rush.${as}.${gameId}`;

function readCache(as: Identity, gameId: string): RushState | null {
  try {
    const raw = localStorage.getItem(cacheKey(as, gameId));
    return raw ? (JSON.parse(raw) as RushState) : null;
  } catch {
    return null;
  }
}

/** Mode « Ruée » (D87) : état public de la capture, décidé par le serveur. */
export function useRush({ socket, gameId, as }: { socket: LiveSocket | null; gameId: string | null; as: Identity }) {
  const [state, setState] = useState<RushState | null>(() => (gameId ? readCache(as, gameId) : null));

  const receive = useCallback(
    (s: RushState) => {
      if (!gameId) return;
      setState(s);
      writeCache(cacheKey(as, gameId), s);
    },
    [gameId, as],
  );

  useEffect(() => {
    setState(gameId ? readCache(as, gameId) : null);
  }, [gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const s = await api<RushState>(`/games/${gameId}/rush-state`, { as }).catch(() => null);
    if (s) receive(s);
  }, [gameId, as, receive]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const update = ({ gameId: g, ...s }: RushState & { gameId: string }) => g === gameId && receive(s);
    socket.on('connect', onConnect);
    socket.on('rush:update', update);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('rush:update', update);
    };
  }, [socket, gameId, refresh, receive]);

  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  const reset = useCallback(async () => receive(await api<RushState>(`/games/${gameId}/rush/reset`, { as, method: 'POST' })), [gameId, as, receive]);
  /** Arbitrage de l'orga : donner un secteur aux attaquants ou le rendre à la défense. */
  const assign = useCallback(
    async (zoneId: string, side: 'attackers' | 'defenders') => receive(await api<RushState>(`/games/${gameId}/rush/sectors/${zoneId}`, { as, method: 'POST', body: { side } })),
    [gameId, as, receive],
  );

  return { state, refresh, reset, assign };
}
