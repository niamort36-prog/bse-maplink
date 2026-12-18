import { useCallback, useEffect, useState } from 'react';
import type { BrState, BrWarning } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

/** Gardé hors ligne sous `bse.br.*`, effacé en quittant la partie. */
const cacheKey = (as: Identity, gameId: string) => `bse.br.${as}.${gameId}`;

function readCache(as: Identity, gameId: string): BrState | null {
  try {
    const raw = localStorage.getItem(cacheKey(as, gameId));
    return raw ? (JSON.parse(raw) as BrState) : null;
  } catch {
    return null;
  }
}

/**
 * Battle Royale (D99) : état décidé par le serveur, et pour un joueur son propre
 * avertissement hors zone (`warning`), envoyé à lui seul.
 */
export function useBr({ socket, gameId, as }: { socket: LiveSocket | null; gameId: string | null; as: Identity }) {
  const [state, setState] = useState<BrState | null>(() => (gameId ? readCache(as, gameId) : null));
  const [warning, setWarning] = useState<BrWarning | null>(null);

  const receive = useCallback(
    (s: BrState) => {
      if (!gameId) return;
      setState(s);
      writeCache(cacheKey(as, gameId), { ...s, me: null });
      // La route donne l'état du joueur qui demande : on le reprend à la reconnexion.
      if (s.me) setWarning(s.me.eliminateAt && !s.me.eliminated ? { outside: true, eliminateAt: s.me.eliminateAt, graceSec: s.rules.graceSec } : null);
    },
    [gameId, as],
  );

  useEffect(() => {
    setState(gameId ? readCache(as, gameId) : null);
    setWarning(null);
  }, [gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const s = await api<BrState>(`/games/${gameId}/br-state`, { as }).catch(() => null);
    if (s) receive(s);
  }, [gameId, as, receive]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const update = ({ gameId: g, ...s }: BrState & { gameId: string }) => g === gameId && receive(s);
    const warn = (w: BrWarning) => setWarning(w.outside ? w : null);
    socket.on('connect', onConnect);
    socket.on('br:update', update);
    socket.on('br:warning', warn);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('br:update', update);
      socket.off('br:warning', warn);
    };
  }, [socket, gameId, refresh, receive]);

  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  const post = useCallback(
    async (path: string, body?: object) => receive(await api<BrState>(`/games/${gameId}/br/${path}`, { as, method: 'POST', ...(body ? { body } : {}) })),
    [gameId, as, receive],
  );
  const reset = useCallback(() => post('reset'), [post]);
  const eliminate = useCallback((membershipId: string) => post('eliminate', { membershipId }), [post]);
  const revive = useCallback((membershipId: string) => post('revive', { membershipId }), [post]);

  return { state, warning, refresh, reset, eliminate, revive };
}
