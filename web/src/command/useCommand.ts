import { useCallback, useEffect, useState } from 'react';
import type { CommandState } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

/** Gardé hors ligne sous `bse.command.*`, effacé en quittant la partie. */
const cacheKey = (as: Identity, gameId: string) => `bse.command.${as}.${gameId}`;

function readCache(as: Identity, gameId: string): CommandState | null {
  try {
    const raw = localStorage.getItem(cacheKey(as, gameId));
    return raw ? (JSON.parse(raw) as CommandState) : null;
  } catch {
    return null;
  }
}

/** Économie de perks (D88) : prix, soldes et mouvements que l'appelant a le droit de voir. */
export function useCommand({ socket, gameId, as }: { socket: LiveSocket | null; gameId: string | null; as: Identity }) {
  const [state, setState] = useState<CommandState | null>(() => (gameId ? readCache(as, gameId) : null));

  useEffect(() => {
    setState(gameId ? readCache(as, gameId) : null);
  }, [gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const s = await api<CommandState>(`/games/${gameId}/command`, { as }).catch(() => null);
    if (!s) return;
    setState(s);
    writeCache(cacheKey(as, gameId), s);
  }, [gameId, as]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onChange = () => void refresh();
    socket.on('connect', onChange);
    socket.on('command:update', onChange);
    socket.on('command:changed', onChange);
    if (socket.connected) onChange();
    return () => {
      socket.off('connect', onChange);
      socket.off('command:update', onChange);
      socket.off('command:changed', onChange);
    };
  }, [socket, gameId, refresh]);

  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  const adjust = useCallback(
    async (teamId: string, delta: number, note: string) => {
      const s = await api<CommandState>(`/games/${gameId}/command/adjust`, { as, method: 'POST', body: { teamId, delta, note } });
      setState(s);
    },
    [gameId, as],
  );

  return { state, refresh, adjust };
}

/** Solde d'une équipe, ou null si l'économie est coupée ou inconnue. */
export const pointsOf = (s: CommandState | null, teamId: string | null | undefined): number | null =>
  s?.enabled && teamId ? (s.balances.find((b) => b.teamId === teamId)?.points ?? 0) : null;
