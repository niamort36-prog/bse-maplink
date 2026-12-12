import { useCallback, useEffect, useState } from 'react';
import type { MortarShot, MortarState } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

/** Gardé hors ligne sous `bse.mortar.*`, effacé en quittant la partie. */
const cacheKey = (as: Identity, gameId: string) => `bse.mortar.${as}.${gameId}`;
const EMPTY: MortarState = { enabled: false, mortars: [], shots: [], sync: null };

function readCache(as: Identity, gameId: string): MortarState {
  try {
    return (JSON.parse(localStorage.getItem(cacheKey(as, gameId)) ?? 'null') as MortarState | null) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

/**
 * BravoSierraMortar (D79) : mortier de l'équipe, tirs en vol (trajectoire, équipe
 * qui tire) et impacts (tous). Le serveur filtre ; ici on garde et on fusionne.
 */
export function useMortars({ socket, gameId, as }: { socket: LiveSocket | null; gameId: string | null; as: Identity }) {
  const [state, setState] = useState<MortarState>(() => (gameId ? readCache(as, gameId) : EMPTY));

  const save = useCallback(
    (next: MortarState) => {
      if (gameId) writeCache(cacheKey(as, gameId), next);
      return next;
    },
    [gameId, as],
  );

  useEffect(() => {
    setState(gameId ? readCache(as, gameId) : EMPTY);
  }, [gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const s = await api<MortarState>(`/games/${gameId}/mortars`, { as }).catch(() => null);
    if (s) setState(save(s));
  }, [gameId, as, save]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const position = (p: { gameId: string; bsmTeam: 'blue' | 'red'; teamId: string | null; position: [number, number]; updatedAt: string }) => {
      if (p.gameId !== gameId) return;
      setState((s) => save({ ...s, mortars: [...s.mortars.filter((m) => m.bsmTeam !== p.bsmTeam), { bsmTeam: p.bsmTeam, teamId: p.teamId, position: p.position, updatedAt: p.updatedAt }] }));
    };
    const shot = ({ gameId: g, ...sh }: MortarShot & { gameId: string }) => {
      if (g !== gameId) return;
      // Un impact adverse n'a pas de départ : on garde celui qu'on connaissait déjà.
      setState((s) => {
        const prev = s.shots.find((x) => x.id === sh.id);
        const merged = prev ? { ...prev, ...sh, start: sh.start ?? prev.start, by: sh.by ?? prev.by } : sh;
        return save({ ...s, shots: [merged, ...s.shots.filter((x) => x.id !== sh.id)].slice(0, 50) });
      });
    };
    socket.on('connect', onConnect);
    socket.on('mortar:changed', onConnect);
    socket.on('mortar:position', position);
    socket.on('mortar:shot', shot);
    socket.on('mortar:impact', shot);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('mortar:changed', onConnect);
      socket.off('mortar:position', position);
      socket.off('mortar:shot', shot);
      socket.off('mortar:impact', shot);
    };
  }, [socket, gameId, refresh, save]);

  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  return { state, refresh };
}
