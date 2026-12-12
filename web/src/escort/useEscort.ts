import { useCallback, useEffect, useState } from 'react';
import type { EscortState } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

/** Gardé hors ligne sous `bse.escort.*`, effacé en quittant la partie. */
const cacheKey = (as: Identity, gameId: string) => `bse.escort.${as}.${gameId}`;

/** État vu d'ici : `localAt` = heure locale de réception, 0 si lu dans le cache (rien n'avance). */
export type LiveEscort = EscortState & { localAt: number };

function readCache(as: Identity, gameId: string): LiveEscort | null {
  try {
    const raw = localStorage.getItem(cacheKey(as, gameId));
    return raw ? { ...(JSON.parse(raw) as EscortState), localAt: 0 } : null;
  } catch {
    return null;
  }
}

/**
 * Mode « escorte » (D77) : état filtré par le serveur selon l'appelant
 * (l'équipe qui escorte voit l'avancement, les adversaires presque rien).
 */
export function useEscort({ socket, gameId, as }: { socket: LiveSocket | null; gameId: string | null; as: Identity }) {
  const [state, setState] = useState<LiveEscort | null>(() => (gameId ? readCache(as, gameId) : null));

  const receive = useCallback(
    (s: EscortState) => {
      if (!gameId) return;
      setState({ ...s, localAt: Date.now() });
      writeCache(cacheKey(as, gameId), s);
    },
    [gameId, as],
  );

  useEffect(() => {
    setState(gameId ? readCache(as, gameId) : null);
  }, [gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const s = await api<EscortState>(`/games/${gameId}/escort-state`, { as }).catch(() => null);
    if (s) receive(s);
  }, [gameId, as, receive]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const update = ({ gameId: g, ...s }: EscortState & { gameId: string }) => g === gameId && receive(s);
    socket.on('connect', onConnect);
    socket.on('escort:update', update);
    socket.on('escort:changed', onConnect);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('escort:update', update);
      socket.off('escort:changed', onConnect);
    };
  }, [socket, gameId, refresh, receive]);

  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  const reset = useCallback(async () => receive(await api<EscortState>(`/games/${gameId}/escort/reset`, { as, method: 'POST' })), [gameId, as, receive]);

  return { state, refresh, reset };
}

/** Temps passé dans une étape à l'instant local `now` (avance seulement là où ça compte). */
export function stepProgress(s: LiveEscort, zoneId: string, running: boolean, now: number): number {
  const step = s.steps.find((x) => x.zoneId === zoneId);
  if (!step || step.progressMs === null) return 0;
  const moving = running && s.localAt > 0 && !s.victory && s.current === zoneId && s.paused === null && !step.done;
  return Math.min(step.holdMs, step.progressMs + (moving ? Math.max(0, now - s.localAt) : 0));
}
