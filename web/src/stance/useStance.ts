import { useCallback, useEffect, useRef, useState } from 'react';
import type { Stance, StanceInput, StanceState } from '@bse/shared';
import { api } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';

const NONE: StanceState = { lead: null, mine: null };

/** Dispositif du groupe (D121) : celui que je commande, et ma place dans celui de mon chef. Le serveur calcule tout. */
export function useStance({ socket, gameId, onAlert }: { socket: LiveSocket | null; gameId: string | null; onAlert: (a: Pick<Stance, 'kind' | 'shape' | 'spacing'>) => void }) {
  const [state, setState] = useState<StanceState>(NONE);
  const alert = useRef(onAlert);
  alert.current = onAlert;

  useEffect(() => {
    setState(NONE);
    if (!socket || !gameId) return;
    // Serveur pas encore à jour : la route manque, il n'y a simplement pas de dispositif.
    const refresh = () => void api<StanceState>(`/games/${gameId}/stance`, { as: 'player' }).then(setState, () => {});
    const onAlertEvent = (a: Pick<Stance, 'kind' | 'shape' | 'spacing'>) => alert.current(a);
    refresh();
    socket.on('stance:update', setState);
    socket.on('stance:alert', onAlertEvent);
    socket.on('connect', refresh);
    return () => {
      socket.off('stance:update', setState);
      socket.off('stance:alert', onAlertEvent);
      socket.off('connect', refresh);
    };
  }, [socket, gameId]);

  const start = useCallback(async (body: StanceInput) => setState(await api<StanceState>(`/games/${gameId}/stance`, { as: 'player', method: 'PUT', body })), [gameId]);
  const stop = useCallback(async () => {
    await api(`/games/${gameId}/stance`, { as: 'player', method: 'DELETE' });
    setState((s) => ({ ...s, lead: null }));
  }, [gameId]);
  return { state, start, stop };
}
