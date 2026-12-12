import { useCallback, useEffect, useState } from 'react';
import type { Drone } from '@bse/shared';
import { api, type Identity } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';

/** Drones visibles (D65) : liste serveur puis mises à jour en direct (position, vidéo). */
export function useDrones(socket: LiveSocket | null, gameId: string | null, as: Identity) {
  const [drones, setDrones] = useState<Drone[]>([]);

  const refresh = useCallback(async () => {
    if (!gameId) return setDrones([]);
    const list = await api<Drone[]>(`/games/${gameId}/drones`, { as }).catch(() => null);
    if (list) setDrones(list);
  }, [gameId, as]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const upsert = (d: Drone) =>
      d.gameId === gameId && setDrones((list) => (list.some((x) => x.id === d.id) ? list.map((x) => (x.id === d.id ? d : x)) : [...list, d]));
    const removed = ({ id }: { id: string }) => setDrones((list) => list.filter((x) => x.id !== id));
    const reconnect = () => void refresh();
    socket.on('drone:upserted', upsert);
    socket.on('drone:removed', removed);
    socket.on('connect', reconnect);
    return () => {
      socket.off('drone:upserted', upsert);
      socket.off('drone:removed', removed);
      socket.off('connect', reconnect);
    };
  }, [socket, gameId, refresh]);

  return { drones, refresh };
}
