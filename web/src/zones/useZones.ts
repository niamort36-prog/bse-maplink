import { useCallback, useEffect, useRef, useState } from 'react';
import type { Zone, ZoneAlert, ZoneInput, ZonePatch } from '@bse/shared';
import { api, type Identity } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';

const cacheKey = (gameId: string) => `bse.zones.${gameId}`;

function readCache(gameId: string): Zone[] {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(gameId)) ?? '[]') as Zone[];
  } catch {
    return [];
  }
}

/**
 * Zones visibles (§3.3) : liste serveur + événements temps réel. Gardées en
 * cache local pour rester affichées hors ligne (§4.1). L'orga les modifie en
 * ligne ; les alertes de géofence arrivent par `onAlert`.
 */
export function useZones({ socket, gameId, as, onAlert }: { socket: LiveSocket | null; gameId: string | null; as: Identity; onAlert?: (a: ZoneAlert) => void }) {
  const [zones, setZones] = useState<Zone[]>(() => (gameId ? readCache(gameId) : []));
  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  const save = useCallback(
    (next: Zone[]) => {
      if (gameId) localStorage.setItem(cacheKey(gameId), JSON.stringify(next));
      return next;
    },
    [gameId],
  );

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const list = await api<Zone[]>(`/games/${gameId}/zones`, { as }).catch(() => null);
    if (list) setZones(save(list));
  }, [gameId, as, save]);

  useEffect(() => {
    setZones(gameId ? readCache(gameId) : []);
  }, [gameId]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const upsert = (z: Zone) =>
      z.gameId === gameId && setZones((list) => save(list.some((x) => x.id === z.id) ? list.map((x) => (x.id === z.id ? z : x)) : [...list, z]));
    const removed = ({ id }: { id: string }) => setZones((list) => save(list.filter((x) => x.id !== id)));
    const alert = (a: ZoneAlert) => onAlertRef.current?.(a);
    socket.on('connect', onConnect);
    socket.on('zone:upserted', upsert);
    socket.on('zone:removed', removed);
    socket.on('zone:alert', alert);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('zone:upserted', upsert);
      socket.off('zone:removed', removed);
      socket.off('zone:alert', alert);
    };
  }, [socket, gameId, refresh, save]);

  const create = useCallback(
    async (body: ZoneInput) => {
      const z = await api<Zone>(`/games/${gameId}/zones`, { as, method: 'POST', body });
      setZones((list) => save(list.some((x) => x.id === z.id) ? list : [...list, z]));
      return z;
    },
    [gameId, as, save],
  );
  const update = useCallback(
    async (id: string, body: ZonePatch) => {
      const z = await api<Zone>(`/games/${gameId}/zones/${id}`, { as, method: 'PATCH', body });
      setZones((list) => save(list.map((x) => (x.id === z.id ? z : x))));
      return z;
    },
    [gameId, as, save],
  );
  const remove = useCallback(
    async (id: string) => {
      await api(`/games/${gameId}/zones/${id}`, { as, method: 'DELETE' });
      setZones((list) => save(list.filter((x) => x.id !== id)));
    },
    [gameId, as, save],
  );

  return { zones, refresh, create, update, remove };
}
