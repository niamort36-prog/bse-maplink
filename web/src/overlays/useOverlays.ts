import { useCallback, useEffect, useState } from 'react';
import type { CreateOverlay, MapOverlay, UpdateOverlay } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { readCache, writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

/** Gardé hors ligne sous `bse.overlays.*`, effacé en quittant la partie. */
const cacheKey = (as: Identity, gameId: string) => `bse.overlays.${as}.${gameId}`;
const sorted = (list: MapOverlay[]) => [...list].sort((a, b) => a.order - b.order);

/**
 * Images superposées à la carte (D100) : la liste que l'appelant a le droit de voir,
 * tenue à jour par `overlays:update`. L'orga les crée, règle et retire.
 */
export function useOverlays({ socket, gameId, as }: { socket: LiveSocket | null; gameId: string | null; as: Identity }) {
  const [overlays, setOverlays] = useState<MapOverlay[]>(() => (gameId ? readCache<MapOverlay[]>(cacheKey(as, gameId), []) : []));

  const receive = useCallback(
    (list: MapOverlay[]) => {
      if (!gameId) return;
      setOverlays(sorted(list));
      writeCache(cacheKey(as, gameId), list);
    },
    [gameId, as],
  );

  useEffect(() => {
    setOverlays(gameId ? readCache<MapOverlay[]>(cacheKey(as, gameId), []) : []);
  }, [gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const r = await api<{ overlays: MapOverlay[] }>(`/games/${gameId}/overlays`, { as }).catch(() => null);
    if (r) receive(r.overlays);
  }, [gameId, as, receive]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const update = (p: { gameId: string; overlays: MapOverlay[] }) => p.gameId === gameId && receive(p.overlays);
    socket.on('connect', onConnect);
    socket.on('overlays:update', update);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('overlays:update', update);
    };
  }, [socket, gameId, refresh, receive]);

  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  const create = useCallback(
    async (input: CreateOverlay) => {
      const o = await api<MapOverlay>(`/games/${gameId}/overlays`, { as, method: 'POST', body: input });
      setOverlays((list) => sorted([...list.filter((x) => x.id !== o.id), o]));
      return o;
    },
    [gameId, as],
  );
  /** Réglage affiché tout de suite (glisser une poignée), puis confirmé par le serveur. */
  const preview = useCallback((id: string, patch: Partial<MapOverlay>) => setOverlays((list) => list.map((o) => (o.id === id ? { ...o, ...patch } : o))), []);
  const update = useCallback(
    async (id: string, patch: UpdateOverlay) => {
      preview(id, patch as Partial<MapOverlay>);
      const o = await api<MapOverlay>(`/games/${gameId}/overlays/${id}`, { as, method: 'PATCH', body: patch });
      setOverlays((list) => sorted(list.map((x) => (x.id === id ? o : x))));
      return o;
    },
    [gameId, as, preview],
  );
  const remove = useCallback(
    async (id: string) => {
      await api(`/games/${gameId}/overlays/${id}`, { as, method: 'DELETE' });
      setOverlays((list) => list.filter((x) => x.id !== id));
    },
    [gameId, as],
  );

  return { overlays, refresh, create, update, preview, remove };
}
